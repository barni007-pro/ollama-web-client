# Ollama Web Client v1.9.1

## Highlights

### Unified Default `web_search` Tool (`v2.0.0`)
Consolidated the two separate web search tools (`web_search_serper_jina.json` and `web_search_tavily_searxng.json`) into a single, flexible default tool:

- **All Providers in One Tool (`tools/web_search.json`)**: Supports **Serper.dev (Google Web & News)**, **Jina Search**, **Tavily** (official API with API key or custom proxy), and self-hosted **SearXNG** in one configurable script (`id: "web_search_v1"`, `toolVersion: "2.0.0"`, enabled by default).
- **Provider Priority & Keyless Fallback**: Allows selecting a `PREFERRED_PROVIDER` (`'auto'`, `'serper'`, `'jina'`, `'tavily'`, `'searxng'`) and automatically falls back to **Tagesschau**, **Wikipedia (DE/EN)**, and **Wikinews (DE)** with URL deduplication when no provider key is configured.
- **Catalog Cleanup & Cross-Reference Update**: Removed the two superseded search tool files, updated `read_webpage` (`v1.2.1`) to reference `web_search` in its `systemHint`, and synchronized `tools/index.json`.

### New Optional Catalog Tools: `weather` & `run_ssh`
Expanded the online GitHub tool catalog with two optional tools:

- **`weather` (`tools/weather.json`, `v1.0.0`)**: JavaScript tool using OpenWeatherMap API 2.5 to retrieve current weather conditions and 5-day / 3-hour forecasts with daily summaries.
- **`run_ssh` (`tools/run_ssh.json`, `v1.1.0`)**: Local Python tool for executing non-interactive POSIX shell commands (`sh`/`bash`) on remote Linux/macOS/NAS hosts via OpenSSH, supporting `~/.ssh/config`, named `SSH_PROFILES`, optional host allowlists, configurable timeouts, and execution confirmation enabled by default.

### Extended Tool Timeouts (up to 10 Minutes) & Max Tool Calls (up to 200)
Improved support for longer-running commands and complex multi-step agentic workflows:

- **Tool Timeouts up to `600,000 ms` (10 Minutes)**: Raised the maximum configurable tool timeout from `120,000 ms` to **`600,000 ms`** across the Tool Editor (`index.html`), storage/validation (`src/toolStorage.js`, `src/i18n.js`), Node.js Python runner (`pythonRunner.mjs`), and Windows Desktop App (`desktop-win/LocalServer.cs`).
- **No Premature HTTP Timeouts**: Disabled Node.js HTTP request/socket timeouts in `server.mjs`, `vite.config.js`, and `pythonRunner.mjs` so Python tools running longer than 5 minutes complete reliably.
- **Command Tool Timeout Parameters**: Raised `timeoutMs` to `600,000 ms` and increased configurable command/connection timeouts up to `600` seconds in **`coding_run_powershell`** (`v1.3.0`) and **`run_ssh`** (`v1.1.0`).
- **Max Tool Calls (`1–200`)**: Increased the upper limit for consecutive tool-calling iterations per message from `100` to **`200`** in `src/settingsStorage.js`, `index.html`, and localized tooltips.

## Improvements & Fixes

- **Alphabetical Sorting in Settings Manager & Tool Manager**: Sorted entries alphabetically (locale-aware, case-insensitive, natural numeric order) in the **Settings Manager**, the **sidebar Settings quick switcher**, the **Tool Manager**, and the **GitHub Catalog** status groups.
- **Documentation**: Updated `README.md` and `README_DE.md` to reflect the unified `web_search` tool, extended tool timeouts (`100 ms` – `600,000 ms`), `1–200` max tool calls, and alphabetical sorting.

## Windows Desktop App

- Updated embedded frontend bundle (`dist.zip`), raised local Python runner `MaxTimeoutMs` to `600,000 ms`, updated `.csproj` and Inno Setup script (`OllamaWebClient.iss`), and compiled `OllamaWebClient.exe` for **v1.9.1**.
