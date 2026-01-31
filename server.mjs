/**
 * Codex/ChatGPT SSE Keepalive Proxy
 *
 * A stable reverse proxy for SSE connections to chatgpt.com
 * Features:
 * - HTTP keepalive with connection pooling
 * - Proper SSE streaming with heartbeat
 * - Long timeout settings to prevent disconnection
 * - Clean header handling for proxy transparency
 */

import express from "express";
import { request, Agent } from "undici";

const app = express();

// Allow larger body for multi-context requests
app.use(express.json({ limit: "50mb" }));

const PORT = process.env.PORT || 3000;

// Use environment variable to specify upstream
const UPSTREAM_ORIGIN = process.env.UPSTREAM_ORIGIN || "https://chatgpt.com";

// Enable heartbeat to prevent idle timeout (set via env var)
const HEARTBEAT_INTERVAL = parseInt(process.env.HEARTBEAT_INTERVAL || "15000");

// Enable debug logging
const DEBUG = process.env.DEBUG === "1";

// Key: keepalive + connection pool + extended timeouts to reduce SSE disconnection
const agent = new Agent({
  connect: {
    timeout: 30_000,
  },
  // Connection pool: SSE connections will occupy connections, give enough headroom
  connections: 64,
  pipelining: 0, // SSE should not use pipelining
  keepAliveTimeout: 60_000,
  keepAliveMaxTimeout: 120_000,
});

// Proxy all paths (remove this filter for full-site proxy)
function shouldProxy(path) {
  return (
    path.startsWith("/backend-api/codex/") ||
    path.startsWith("/backend-api/responses") ||
    path.startsWith("/backend-api/conversation") ||
    path.startsWith("/api/auth/")
  );
}

// Copy request headers: remove hop-by-hop headers that could cause upstream issues
function cleanReqHeaders(headers) {
  const h = { ...headers };
  delete h.host;
  delete h.connection;
  delete h["content-length"];
  delete h["accept-encoding"]; // Let upstream send raw stream to reduce decompression interference
  return h;
}

// Copy response headers: remove hop-by-hop headers, ensure SSE is not cached
function cleanResHeaders(headers) {
  const h = { ...headers };
  delete h.connection;
  delete h["content-length"];
  // SSE critical headers
  if ((h["content-type"] || "").includes("text/event-stream")) {
    h["cache-control"] = "no-cache, no-transform";
    h["x-accel-buffering"] = "no"; // Useful for some reverse proxies/gateways
  }
  return h;
}

// Debug logger
function debug(method, ...args) {
  if (DEBUG) {
    console.error(`[${new Date().toISOString()}] ${method}:`, ...args);
  }
}

// Handle all methods uniformly
app.use(async (req, res) => {
  if (!shouldProxy(req.path)) {
    res.status(404).send("Not proxied by this server.");
    return;
  }

  const upstreamUrl = new URL(req.originalUrl, UPSTREAM_ORIGIN);
  const startTime = Date.now();

  debug("REQUEST", req.method, upstreamUrl.href);

  try {
    // undici request body: GET/HEAD should not have body
    const hasBody = !["GET", "HEAD"].includes(req.method);
    const body = hasBody ? JSON.stringify(req.body ?? {}) : undefined;

    const upstream = await request(upstreamUrl, {
      method: req.method,
      headers: {
        ...cleanReqHeaders(req.headers),
        // Preserve client's original accept header
      },
      body,
      dispatcher: agent,
      // Extend timeout: SSE can take a long time
      headersTimeout: 120_000,
      bodyTimeout: 0, // 0 = unlimited (critical for SSE)
      maxRedirections: 0,
    });

    res.status(upstream.statusCode);

    const resHeaders = cleanResHeaders(upstream.headers);
    for (const [k, v] of Object.entries(resHeaders)) {
      if (v == null) continue;
      // undici headers can be string or string[]
      res.setHeader(k, v);
    }

    const isSSE = (upstream.headers["content-type"] || "").includes("text/event-stream");
    debug("RESPONSE", upstream.statusCode, isSSE ? "SSE" : "non-SSE");

    // SSE/streaming: flush headers immediately
    res.flushHeaders?.();

    // Heartbeat to prevent intermediate device idle timeout
    let heartbeat;
    if (isSSE && HEARTBEAT_INTERVAL > 0) {
      heartbeat = setInterval(() => {
        // SSE comment heartbeat (doesn't affect protocol)
        try {
          res.write(": ping\n\n");
          debug("HEARTBEAT", "sent");
        } catch (err) {
          debug("HEARTBEAT", "failed", err.message);
          clearInterval(heartbeat);
        }
      }, HEARTBEAT_INTERVAL);
      res.on("close", () => {
        clearInterval(heartbeat);
        debug("HEARTBEAT", "cleared");
      });
    }

    // Pipe stream (critical: don't buffer in memory)
    upstream.body.on("error", (e) => {
      // When upstream stream errors, try to end client connection to avoid hang
      debug("ERROR", "upstream stream", e.message);
      try { res.end(); } catch {}
    });

    upstream.body.on("end", () => {
      const duration = Date.now() - startTime;
      debug("DONE", `upstream stream ended after ${duration}ms`);
      if (heartbeat) clearInterval(heartbeat);
    });

    // Destroy upstream stream when client disconnects
    req.on("close", () => {
      const duration = Date.now() - startTime;
      debug("CLOSE", `client disconnected after ${duration}ms`);
      try {
        upstream.body?.destroy();
      } catch {}
      if (heartbeat) clearInterval(heartbeat);
    });

    upstream.body.pipe(res);
  } catch (err) {
    const duration = Date.now() - startTime;
    debug("ERROR", `request failed after ${duration}ms`, err);

    // You can often see ECONNRESET / UND_ERR_* here to diagnose who disconnected
    res
      .status(502)
      .json({ error: "upstream_failed", message: String(err?.message || err) });
  }
});

// Handle server errors
app.on("error", (err) => {
  debug("SERVER", "error", err);
});

const server = app.listen(PORT, "127.0.0.1", () => {
  console.log(`SSE keepalive proxy listening on http://127.0.0.1:${PORT}`);
  console.log(`Upstream: ${UPSTREAM_ORIGIN}`);
  console.log(`Heartbeat: ${HEARTBEAT_INTERVAL}ms (set HEARTBEAT_INTERVAL=0 to disable)`);
  console.log(`Debug: ${DEBUG ? "enabled" : "disabled (set DEBUG=1 to enable)"}`);
});

// Graceful shutdown
process.on("SIGTERM", () => {
  debug("SHUTDOWN", "SIGTERM received");
  server.close(() => {
    debug("SHUTDOWN", "server closed");
    process.exit(0);
  });
});

process.on("SIGINT", () => {
  debug("SHUTDOWN", "SIGINT received");
  server.close(() => {
    debug("SHUTDOWN", "server closed");
    process.exit(0);
  });
});
