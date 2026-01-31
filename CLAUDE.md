# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a specialized reverse proxy for Server-Sent Events (SSE) connections to ChatGPT/Codex. It solves connection stability issues with streaming AI API responses by implementing keepalive mechanisms, connection pooling, and heartbeat functionality.

**Technology Stack**: Node.js 18+ (ES Modules), Express.js 4.18.2, Undici 6.19.0

## Architecture

The entire proxy logic is contained in `server.mjs` - a single-file, focused implementation.

### Core Design Principles

1. **Connection Pooling**: Uses Undici Agent with 64 persistent connections and 60s keepalive timeout to reduce connection overhead
2. **Unlimited Body Timeout**: Critical for SSE - `bodyTimeout: 0` ensures long-running streams aren't cut off
3. **Heartbeat Mechanism**: Sends `: ping\n\n` every 15s (configurable) to prevent intermediate proxies from closing idle connections
4. **Zero-Buffer Streaming**: Direct pipe from upstream to client without in-memory buffering for efficiency

### Request Flow

```
Client (Codex CLI) → localhost:3000 (this proxy) → chatgpt.com
```

### Proxy Target Paths

The proxy only handles specific API endpoints. Modify `shouldProxy()` in `server.mjs` to add/remove paths:
- `/backend-api/codex/*`
- `/backend-api/responses`
- `/backend-api/conversation`
- `/api/auth/*`

### Header Handling

Two critical functions manage headers for proxy transparency:

- **`cleanReqHeaders()`**: Removes hop-by-hop headers (`host`, `connection`, `content-length`, `accept-encoding`) to prevent upstream issues
- **`cleanResHeaders()`**: For SSE responses, sets `cache-control: no-cache, no-transform` and `x-accel-buffering: no` to prevent buffering by intermediate proxies

## Development

### Commands

```bash
npm install           # Install dependencies
npm start            # Run the proxy server
npm run dev          # Run with file watching (auto-restart)
```

### Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | 3000 | Listen port |
| `UPSTREAM_ORIGIN` | https://chatgpt.com | Target server |
| `HEARTBEAT_INTERVAL` | 15000 (ms) | Heartbeat timing (0 to disable) |
| `DEBUG` | 0 | Enable debug logging (1 for enabled) |

### Debugging

Set `DEBUG=1` to see detailed logs including:
- Request/response timing
- SSE stream events
- Heartbeat status
- Connection lifecycle
- Error diagnostics

## Key Implementation Details

- **Pipelining disabled**: `pipelining: 0` in Agent config - SSE must not use HTTP pipelining
- **Graceful shutdown**: Handles SIGTERM/SIGINT to cleanly close connections
- **Error resilience**: Proper stream cleanup on disconnection, upstream errors propagate without hanging
- **Express body parser limit**: Set to 50mb for multi-context requests

## Running in Production

The server binds to `127.0.0.1` by default. For production use, ensure proper firewall rules and consider using a process manager like PMJ or systemd.
