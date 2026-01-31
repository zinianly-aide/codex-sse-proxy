# Codex SSE Keepalive Proxy

A stable reverse proxy for Codex/ChatGPT SSE (Server-Sent Events) connections. Runs on Node.js 18+, compatible with Termux.

## Features

- HTTP keepalive with connection pooling (64 connections)
- Proper SSE streaming without buffering
- Extended timeouts to prevent disconnection
- Heartbeat ping every 15s to prevent idle timeout
- Clean header handling for proxy transparency
- Debug logging support

## Installation

```bash
cd ~/codex-sse-proxy
npm install
```

## Usage

### Basic Usage

```bash
npm start
```

The proxy will listen on `http://127.0.0.1:3000` and forward requests to `https://chatgpt.com`.

### Configure Codex CLI

**Option 1: OPENAI_BASE_URL**
```bash
export OPENAI_BASE_URL="http://127.0.0.1:3000"
codex
```

**Option 2: Check Codex config**
```bash
codex --help | grep -i url
codex config --help | grep -i url
```

### With Upstream Proxy (Clash/7890)

Configure the proxy to use an upstream HTTP proxy (e.g., Clash at port 7890):

```bash
# Disable proxy for Codex -> Node
unset ALL_PROXY HTTP_PROXY HTTPS_PROXY

# Set proxy for Node -> Upstream
export HTTPS_PROXY="http://127.0.0.1:7890"
export HTTP_PROXY="http://127.0.0.1:7890"

npm start
```

**Note:** Node's undici may need additional configuration for proxy support. If the proxy doesn't work, see the "Proxy Agent Version" below.

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Listen port |
| `UPSTREAM_ORIGIN` | `https://chatgpt.com` | Upstream server |
| `HEARTBEAT_INTERVAL` | `15000` | Heartbeat interval in ms (0 to disable) |
| `DEBUG` | `0` | Enable debug logging (set to `1`) |

### Examples

```bash
# Custom port
PORT=8080 npm start

# Disable heartbeat
HEARTBEAT_INTERVAL=0 npm start

# Enable debug logging
DEBUG=1 npm start

# All together
PORT=8080 HEARTBEAT_INTERVAL=10000 DEBUG=1 npm start
```

## How It Works

```
Codex CLI -> 127.0.0.1:3000 (this proxy) -> chatgpt.com
             (keepalive, heartbeat, proper SSE handling)
```

### Key Techniques

1. **Connection Pooling**: 64 persistent connections with keepalive
2. **Extended Timeouts**: 120s headers, unlimited body timeout for SSE
3. **Heartbeat**: Sends `: ping\n\n` every 15s to prevent idle timeout
4. **Clean Headers**: Removes hop-by-hop headers for transparency
5. **Direct Pipe**: Streams directly without buffering in memory

## Proxied Paths

Currently proxies:
- `/backend-api/codex/*`
- `/backend-api/responses`
- `/backend-api/conversation`
- `/api/auth/*`

To proxy all paths, modify the `shouldProxy()` function in `server.mjs`:

```javascript
function shouldProxy(path) {
  return true; // Proxy everything
}
```

## Debugging

Enable debug logging to see:
- All requests and responses
- SSE connection status
- Heartbeat activity
- Errors and disconnections
- Request timing

```bash
DEBUG=1 npm start
```

## Logs Location

Debug output goes to stderr. To save logs:

```bash
DEBUG=1 npm start 2>&1 | tee proxy.log
```

## Troubleshooting

### SSE Connections Dropping

1. Check upstream proxy settings
2. Enable debug logging: `DEBUG=1`
3. Try disabling heartbeat: `HEARTBEAT_INTERVAL=0`
4. Increase timeouts in server.mjs

### Upstream Proxy Not Working

undici doesn't automatically respect `HTTP_PROXY` environment variables. You may need a proxy agent. See below.

## Advanced: Proxy Agent Version

If you need undici to use an HTTP proxy, create `server-proxy.mjs`:

```javascript
import { request, Agent, EnvHttpProxyAgent } from "undici";

const agent = new EnvHttpProxyAgent({
  // Will automatically read HTTP_PROXY / HTTPS_PROXY
});

// Use agent in request() call as before
```

Install undici proxy support:
```bash
npm install undici
```

## License

MIT
