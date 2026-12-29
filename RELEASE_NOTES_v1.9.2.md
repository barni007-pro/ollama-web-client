# Ollama Web Client v1.9.2

## Highlights

### Automatic CORS Proxy Fallback for JavaScript Tools (`/api/tools/proxy`)
Eliminated browser and WebView2 CORS blocks when JavaScript tools query self-hosted LAN services (such as **SearXNG**) or websites that do not send `Access-Control-Allow-Origin` headers:

- **Same-Origin Tool Proxy Endpoint (`/api/tools/proxy`)**: Added `/api/tools/proxy` across **Node.js / Docker** (`ollamaProxy.mjs`, `server.mjs`, kept active even when `DISABLE_LOCAL_TOOLS=1`), **Vite dev/preview** (`vite.config.js`), and the **Windows Desktop App** (`desktop-win/LocalServer.cs`).
- **Transparent Sandbox Fallback (`src/toolSandbox.js`)**: `fetch()` inside the JS Web Worker sandbox tries direct browser requests first and automatically retries via `${location.origin}/api/tools/proxy` (`X-Tool-Target` header) on CORS/network errors—allowing self-hosted LAN APIs like SearXNG (`http://192.168.x.x:...`) and `read_webpage` to work out of the box without an external reverse proxy.
- **Hardened Proxy Security**: Enforces same-origin requests, blocks recursive proxy loops, restricts targets to `http://` and `https://`, strips `Cookie`/`Set-Cookie` headers, follows up to 5 redirects (dropping auth headers on cross-origin hops), respects corporate proxy / LAN bypass rules, and tags verified proxy responses with `x-tool-proxy: 1`.

### Improved `web_search` Diagnostics (`v2.0.1`)
- Updated **`web_search`** (`tools/web_search.json`, `v2.0.1`) to include `provider_errors` in fallback results whenever a configured search provider fails, making troubleshooting in the Sandbox Tester immediately transparent.
- Synchronized `tools/index.json` and updated `README.md` / `README_DE.md`.

## Windows Desktop App

- Updated embedded frontend bundle (`dist.zip`), added `/api/tools/proxy` to `LocalServer.cs`, bumped `.csproj` and Inno Setup script (`OllamaWebClient.iss`), and compiled `OllamaWebClient.exe` for **v1.9.2**.
