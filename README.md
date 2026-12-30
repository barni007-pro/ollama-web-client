# 🦙 Ollama Web Client

> 🇩🇪 [Deutsche Version (README_DE.md)](README_DE.md)

A lightweight, modern Progressive Web App (PWA) and desktop-ready web client for local and remote [Ollama](https://ollama.com/) servers. Built with vanilla JavaScript and Vite, it features real-time streaming, thinking/reasoning model support, local Text-to-Speech (Speech) audio generation, multimodal file & screenshot attachments, LaTeX math and syntax-highlighted Markdown rendering, and a built-in client-side **Tool Calling** engine supporting both sandboxed JavaScript (Web Workers) and local Python scripts.

![Ollama Web Client Screenshot](screenshots/01.png)

---

## ✨ Features

### 🔌 Connection & Model Management
- **Server Manager & Multi-Server Profiles**: Save and organize multiple Ollama server profiles (name, base URL, and optional **Bearer API Key**) for local (`http://localhost:11434`), LAN, or cloud endpoints (such as `https://ollama.com`).
  - **Quick Switcher**: Switch active servers directly from a compact sidebar dropdown with live URL preview and reconnect button.
  - **Live Connection Testing**: Check individual servers—or test all servers in parallel—to inspect online/offline status, Ollama version, and response latency (`ms`), including an inline connection test in the server editor before saving.
  - **JSON Import & Export**: Export single server profiles or your entire server list as JSON and import/merge them across devices.
  - **Automatic Migration**: Existing `ollama_url` / `ollama_api_key` settings in `localStorage` are automatically migrated into an initial server profile.
- **Built-in CORS & Corporate Proxy Support**: When running via the local Node.js server, Vite dev server, or Docker container, requests to external and LAN Ollama servers are automatically routed through `/ollama-proxy` to avoid browser CORS and mixed-content errors, with full support for `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, and an interactive **HTTP 407 Proxy Authentication** dialog (credentials are stored in session memory only).
- **Model Inspector & `/api/show` Dialog**: Displays detailed model metadata (family, parameter count, quantization, maximum context length) and capability badges (e.g., `vision`, `tools`, `thinking`, `speech`) in the sidebar, plus a dedicated **Model Information** button that opens the full `/api/show` JSON response in an interactive, collapsible tree viewer (with expand/collapse all, copy JSON, and live refresh).
- **Running Processes Monitor (`/api/ps`)**: Live modal polling every 5 seconds to monitor models currently loaded in memory, including size, VRAM/CPU processor split, context window, and expiration countdown.

### 💬 Rich Chat Experience
- **Real-Time Streaming**: Token-by-token streaming with instant stop/abort control and per-message performance stats (tokens/sec, input tokens, output tokens).
- **Thinking / Reasoning Models**: Automatically detects thinking-capable models, lets you toggle or select reasoning levels, and displays model thought processes in collapsible **Thinking** blocks.
- **Speech Output (Text-to-Speech via `/v1/audio/speech`)**: Automatically detects speech-capable models (such as `lfm3-audio` or `phonon`) from `/api/show` (`capabilities` & `voices`), reveals a **SPEECH** checkbox with an inline voice selector in the sidebar (remembered per model), sends the prompt text as `"input"` to `/v1/audio/speech`, and renders the generated audio directly in chat with an HTML5 player, voice badge, automatic streaming WAV header fix, and one-click `.wav` download.
- **Markdown, Code & Math Rendering**:
  - GitHub Flavored Markdown (`marked`) with XSS sanitization (`DOMPurify`).
  - Syntax highlighting (`highlight.js`) with one-click **Copy** and **Download as File** buttons on every code block.
  - Inline (`$...$`, `\(...\)`) and block (`$$...$$`, `\[...\]`) LaTeX math rendering powered by **KaTeX**.
- **Bilingual UI (i18n)**: Switch seamlessly between **English** and **German** directly from the sidebar.
- **Collapsible Sidebar, Persistent History & PythonRunner Status Chip**: Conversations, server profiles, and settings profiles are automatically saved in `localStorage`. The sidebar footer displays the app version alongside a live **PythonRunner** status chip (green/red) that checks local runner and Python 3 availability and opens an interactive setup & custom runner URL dialog.

### 📎 Multimodal Attachments & Screenshot Capture
- **Images (Vision)**: Attach `PNG`, `JPEG`, `GIF`, `WebP`, or `BMP` images for vision-capable Ollama models.
- **PDF Text Extraction**: Client-side PDF parsing powered by `pdfjs-dist` (including CMap and standard font support).
- **Text & Code Files**: Attach `.txt`, `.md`, `.xml`, `.json`, `.csv`, `.log`, `.yml`, `.yaml`, `.html`, `.css`, `.js`, `.ts`, `.py`, `.sql`, and other text formats.
- **Drag & Drop & Clipboard Paste**: Drop files directly onto the chat area or paste images straight from your clipboard (`Ctrl+V`).
- **Built-in Screenshot & Crop Tool**: Capture a screen, window, or tab directly from the browser (`getDisplayMedia`) and interactively crop a region—or attach the full capture—before sending.

### 🛠️ Client-Side Tool Calling, Coding Assistant & Tool Manager
- **Visual Tool Manager & Editor**: Create, edit, toggle, import, export (JSON), or reset tools directly in the browser (displayed in alphabetical order).
  - **Tool Versioning (`toolVersion`)**: Every tool carries a SemVer version (e.g. `1.0.0`) displayed as a badge in the Tool Manager and editable in the Tool Editor; locally edited tools are automatically flagged (`customized`).
  - **Load & Update Tools from GitHub (`☁️ GitHub Catalog`)**: Browse, install, or update official tools directly from GitHub (`tools/index.json`) inside the Tool Manager—without needing a full app update. Automatically compares installed vs. online versions, supports **Update all** and **Reinstall**, checks `minAppVersion` compatibility, preserves each tool's enabled/disabled state on update, and warns before overwriting locally customized tools.
  - Visual **Parameter Builder** (`string`, `number`, `boolean`, required flags).
  - **Execution Confirmation (`requireConfirmation`)**: Optional per-tool safety flag (shown as a `🛡️ Confirm` badge in the tool list). Before running in chat, an interactive confirmation dialog displays the tool name, runtime, active workspace, highlighted command, and JSON parameters so you can **Run** or **Deny**.
  - **Bulk Toggle Controls**: One-click buttons in the Tool Manager to enable/disable all `coding_*` tools together or toggle all tools at once.
  - Optional **System Prompt Hint** automatically appended when a tool is active.
  - Syntax-highlighted code editor with configurable execution timeout (`100 ms` – `600,000 ms`, up to 10 minutes).
  - Built-in **Sandbox Tester** to test tools with custom JSON arguments before using them in chat.
  - Configurable maximum tool-calling iterations per message (`1` – `200`, default: `20`).

| Tool Manager & GitHub Catalog | Tool Editor & Sandbox Tester |
| :---: | :---: |
| ![Tool Manager](screenshots/04.png) | ![Tool Editor](screenshots/03.png) |

- **Sidebar Workspace Selector**:
  - Configure your local project directory directly in the **Tools** section of the sidebar—by typing a path or using the native OS **Folder Picker Dialog** via `/api/tools/pick-folder` (Windows, macOS, Linux).
  - Automatically passed as both working directory (`cwd`) and `CODING_WORKSPACE_ROOT` sandbox boundary to local Python tools (blocking path traversal outside the workspace) and appended to the system prompt whenever `coding_*` tools are active.
- **Dual Execution Runtimes**:
  - **JavaScript (Web Worker Sandbox)**: Runs isolated in a browser Web Worker (`importScripts` disabled) with `async/await` and `fetch()` support, automatic CORS-proxy fallback (`/api/tools/proxy`) for LAN/self-hosted APIs such as SearXNG, and enforced timeouts.
  - **Python (Local Runner)**: Executes Python tools locally via `/api/tools/python` (receives parameters in `args` and `sys.argv[1]`, returns `stdout`). Even when the UI is served from Docker/NAS, it automatically falls back to a local client runner at `http://127.0.0.1:4173/api/tools/python`.
- **Built-in Default Tools** *(English schemas & system prompt hints for reliable LLM tool calling)*:
  - `get_current_time` – Current date, time, weekday, and IANA timezone.
  - `calculate` – Safe mathematical expression evaluator.
  - `web_search` – Unified web & news search (supports optional Serper.dev/Google, Jina Search, Tavily, or self-hosted SearXNG, with Tagesschau/Wikipedia/Wikinews fallback).
  - `read_webpage` – Fetches and converts web pages into clean Markdown/text (via Jina Reader, optional custom proxy, or direct fetch).
  - `wikipedia` – Searches and retrieves Wikipedia articles in multiple languages.
  - `graphhopper` – Route planning, multi-stop route optimization (VRP), and geocoding via GraphHopper (with optional OSM Nominatim fallback).
  - **Coding Assistant Tools (`coding_*`, local Python runtime, disabled by default and toggleable with one click)**:
    - `coding_list_dir` – Reads a project's directory tree (automatically skipping `node_modules`, `.git`, `dist`, etc.).
    - `coding_find_files` – Recursively searches for files by glob/name pattern.
    - `coding_grep_search` – Full-text and regex search across project files with file filters and line numbers.
    - `coding_read_file` – Reads text files with line numbers (full file or targeted `start_line`/`end_line` slices).
    - `coding_write_file` *(confirmation enabled)* – Creates, overwrites, or appends to files (auto-creating parent directories).
    - `coding_edit_file` *(confirmation enabled)* – Targeted search-and-replace editing preserving line endings with unified diff output.
    - `coding_move_path` *(confirmation enabled)* – Moves or renames files and directories safely within the workspace.
    - `coding_copy_path` *(confirmation enabled)* – Copies files and directories recursively within the workspace.
    - `coding_delete_path` *(confirmation enabled)* – Deletes files or folders with guards against root/home/CWD deletion.
    - `coding_run_powershell` *(confirmation enabled)* – Runs PowerShell commands in the workspace with UTF-8 output, timeout, exit code, and output truncation.
  - All tool definitions and the catalog manifest (`index.json`) live in [`tools/`](tools/) (including optional catalog tools such as `weather.json` for OpenWeatherMap, `run_ssh.json` for remote POSIX SSH commands, and `run_remote_powershell.json` for remote Windows PowerShell via WinRM/AD, as well as the combined `coding_tools_bundle.json`).

### 💾 Save, Load & Export
- **Save & Load Chat (JSON)**: Save complete chat histories (messages, attachments, and model metadata) as JSON and reload them later to resume conversations without overwriting your active settings profile.
- **Export as Markdown (`.md`)**: Download the full conversation as a clean Markdown file.
- **Export as PDF**: Generates sharp, searchable vector PDFs via the browser's print dialog—preserving KaTeX formulas, syntax-highlighted code blocks, tables, thinking blocks, and attached images.

### ⚙️ Settings Manager, Fine-Grained Parameters & Debugging
- **Settings Manager & Multi-Settings Profiles**: Create, edit, **duplicate**, delete, and organize multiple named parameter presets (e.g., *Standard*, *Coding*, *Creative*, sorted alphabetically)—managed just like servers.
  - **Quick Switcher**: Switch active settings profiles directly from a sidebar dropdown with a multi-line full parameter name summary preview and a **Manage** button.
  - **Individually Toggleable Ollama Parameters**: Enable only the parameters you want to override—with range sliders for bounded values and interactive `?` help tooltips on every field: `temperature`, `top_p`, `top_k`, `min_p`, `repeat_penalty`, `repeat_last_n`, `presence_penalty`, `frequency_penalty`, `seed`, `num_ctx` (from `512` up to `2M` with fine-grained steps), `num_keep`, `num_predict`, `draft_num_predict`, `stop` sequences, custom **System Prompt**, **`keep_alive`** (`0` to unload immediately, presets from `1m` to `24h`, `-1` for unlimited, or custom durations), and maximum tool-calling iterations.
  - **JSON Import & Export**: Export individual settings profiles or all profiles at once as JSON and import/merge them across devices.
  - **Automatic Migration**: Existing single settings in `localStorage` are automatically migrated into an initial `Standard` profile.
- **Debug Mode & Console**: Toggle debug logging and inspect raw Ollama API requests, responses, and errors in a dedicated Debug Window.
- **PWA & Native Desktop Window**: Installable as a Progressive Web App (Service Worker + Web App Manifest) or launchable on Windows as a standalone, chromeless desktop window.

![Settings Profile Editor](screenshots/02.png)

---

## 📋 Prerequisites

- **[Ollama](https://ollama.com/)** running locally (`http://localhost:11434`) or on a reachable server, with at least one model pulled (e.g., `ollama pull llama3.2`).
- **For the Native Windows Desktop App (recommended on Windows)**: Windows 10/11 (Edge WebView2 is preinstalled). With the portable ZIP release (`OllamaWebClient_portable...zip`) from GitHub, **no Node.js and no separate Python runner service** are required.
- **For Local Node.js Installation**: [Node.js](https://nodejs.org/) v20 or newer (`npm` included).
- **For Local Python Tools** *(optional)*: Python 3 (`python`, `python3`, or `py -3` in `PATH`).
- **For Docker Installation**: [Docker](https://www.docker.com/) (or Synology Container Manager / Podman).

---

## 🚀 Installation

### Option 1: Native Windows Desktop App *(Recommended on Windows – All-in-One)*

The native Windows application (`OllamaWebClient.exe`, built with **.NET 8 + Edge WebView2**) bundles everything into a single desktop app—**no Node.js, no browser CORS issues, and no separate `pythonRunner` service required**:

- ✅ **All-in-One**: Embedded web frontend, CORS-free streaming `/ollama-proxy` (with Windows system proxy & corporate proxy support), built-in local Python/coding tool runner (`/api/tools/python`), and native Windows folder picker (`/api/tools/pick-folder`).
- ✅ **No separate `pythonRunner` service needed**: Python and `coding_*` tools work immediately out of the box (as long as Python 3 is installed on your PC).
- ✅ **Persistent storage**: Server profiles, settings profiles, chat history, and window size are automatically saved under `%LOCALAPPDATA%\OllamaWebClient\` (dedicated internal port `4179`, single-instance guard).

#### Quick Start (Portable ZIP from GitHub)
1. Download the portable archive **`OllamaWebClient_portable...zip`** (including required runtimes) from **[GitHub Releases](https://github.com/barni007-pro/ollama-web-client/releases)**.
2. Extract the ZIP archive into any folder.
3. Double-click **`OllamaWebClient.exe`** to launch—done.

#### Build from Source *(optional, for developers with .NET 8 SDK & Node.js)*
```powershell
# Lightweight build (requires .NET 8 Desktop Runtime on the target PC, works offline from NuGet cache)
.\desktop-win\build-desktop.ps1

# Self-contained single-file EXE including .NET runtime (no .NET installation needed on target PC)
.\desktop-win\build-desktop.ps1 -SelfContained
```
The compiled application is written to `desktop-win\publish\OllamaWebClient.exe`.

---

### Option 2: Local Installation (Node.js)

#### 1. Clone the repository and install dependencies
```bash
git clone https://github.com/barni007-pro/ollama-web-client.git
cd ollama-web-client
npm install
```

#### 2A. Run in Development Mode
```bash
npm run dev
```
The app will be available at `http://localhost:5173`.
The Vite dev server automatically proxies `/ollama/*` to `http://127.0.0.1:11434` and exposes `/ollama-proxy`, `/api/tools/python`, and `/api/tools/pick-folder`.

#### 2B. Build and Run with the Lightweight Local Node Server
```bash
npm run build
node server.mjs
```
The built app is served at `http://127.0.0.1:4173` with zero external runtime dependencies.

**Optional Environment Variables for `server.mjs`:**

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `4173` | Port for the local HTTP server |
| `HOST` | `127.0.0.1` | Bind address (`0.0.0.0` to allow LAN access) |
| `OLLAMA_TARGET` | `http://127.0.0.1:11434` | Default Ollama target for the `/ollama/*` proxy |
| `AUTO_SHUTDOWN` | `1` | Set to `0` to disable auto-shutdown after closing the last tab and disable `/__shutdown` (default in Docker) |
| `DISABLE_LOCAL_TOOLS` | `0` | Set to `1` to disable `/api/tools/python` and `/api/tools/pick-folder` on the server (default in Docker, triggers local client fallback) |
| `PYTHON_BIN` | Auto-detected | Path to a specific Python executable for Python tools |
| `PYTHON_RUNNER_ALLOWED_ORIGINS` | Localhost & private LAN | Comma-separated extra CORS origins allowed to call `/api/tools/python` |
| `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` | *(unset)* | Optional corporate proxy configuration for `/ollama-proxy` |

#### 2C. Windows Standalone Desktop App Mode
On Windows, you can launch the client in a chromeless Edge/Chrome app window (automatically building `dist/` on first run and starting `server.mjs` in the background):

- **Direct launch**: Run `.\start-app.ps1` or double-click `Ollama Web Client.vbs` (windowless launcher).
- **Create Desktop Shortcut**: Run the following in PowerShell to add an **Ollama Web Client** shortcut with its custom icon to your Desktop:
  ```powershell
  .\create-desktop-shortcut.ps1
  ```

#### 2D. macOS Standalone Desktop App Mode
On macOS, you can launch the client locally with a double-click (automatically running `npm install` / `npm run build` on first run and starting `server.mjs` in the background):

1. Make the launcher scripts executable once in Terminal:
   ```bash
   chmod +x start-app.command stop-app.command
   ```
2. Double-click `start-app.command` in Finder (opens as a standalone app window in Chrome/Edge, or in Safari as fallback).
   - *Tip for Safari (macOS Sonoma+)*: Choose **File → Add to Dock** to pin it as a standalone macOS web app.
   - To stop the background server manually, double-click `stop-app.command`.

---

### Option 3: Docker Container / Web Version (e.g. Synology NAS)

The included multi-stage [`Dockerfile`](Dockerfile) builds the Vite application with `node:20-alpine` and serves the production bundle via the lightweight zero-dependency Node.js server (`server.mjs`, including `/ollama-proxy`) on container port `80`.

#### 1. Build the Docker Image
```bash
docker build -t ollama-web-client:latest .
```

If you are building behind a corporate HTTP(S) proxy, pass the optional build arguments (proxy credentials are only used during the build stage and are **not** included in the final image):
```bash
docker build \
  --build-arg HTTP_PROXY="http://user:password@proxy.example.com:8080" \
  --build-arg HTTPS_PROXY="http://user:password@proxy.example.com:8080" \
  --build-arg NO_PROXY="localhost,127.0.0.1" \
  --build-arg VERIFY_SSL="true" \
  -t ollama-web-client:latest .
```
*(Set `VERIFY_SSL="false"` only if your corporate proxy performs SSL inspection with an untrusted certificate.)*

#### 2. Run the Container
```bash
docker run -d \
  --name ollama-web-client \
  --restart unless-stopped \
  --add-host=host.docker.internal:host-gateway \
  -p 3135:80 \
  ollama-web-client:latest
```
Open `http://localhost:3135` (or `http://<your-server-ip>:3135`) in your browser.

#### Alternative: Docker Compose
Create a `docker-compose.yml` file in the project root:
```yaml
services:
  ollama-web-client:
    build: .
    container_name: ollama-web-client
    restart: unless-stopped
    extra_hosts:
      - "host.docker.internal:host-gateway"
    ports:
      - "3135:80"
```
Start the container with:
```bash
docker compose up -d --build
```

#### ⚠️ Important Notes for Docker Deployment

1. **Built-in `/ollama-proxy` & Automatic Connection Routing**:
   - When accessed from a remote host (e.g. Docker / Synology NAS), the client tries a **direct browser connection first** (keeping intranet/VPN servers reachable from your PC) and automatically falls back to `/ollama-proxy` inside the container if blocked by CORS or mixed-content restrictions (`https://` → `http://`).
   - Cloud endpoints (e.g. `https://ollama.com`), LAN Ollama servers (`http://192.168.x.x:11434`), and Ollama running on the Docker host (`http://host.docker.internal:11434`) work without manual CORS configuration.
   - **Special case: local Ollama on the client PC (`http://localhost:11434`)**: Loopback targets (`localhost`, `127.0.0.1`, `[::1]`) always connect directly from your browser to your PC (because `localhost` inside the container refers to the container itself). Either set `OLLAMA_ORIGINS="*"` on your PC, or expose Ollama on your LAN (`OLLAMA_HOST=0.0.0.0`) and use your PC's LAN IP:
     - **Linux / macOS**:
       ```bash
       OLLAMA_ORIGINS="*" ollama serve
       ```
     - **Windows (PowerShell)**:
       ```powershell
       [System.Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "*", "User")
       ```
       *(Restart Ollama afterward.)*

2. **Using Python & Coding Tools with the Web Version (Docker / NAS) – Local `pythonRunner` Service Required**:
   - **JavaScript tools** run 100% client-side in your browser's Web Worker and work immediately in the web version.
   - **Python & `coding_*` tools** require access to your local machine (Python, PowerShell, local workspace files). Because browsers do not allow web pages to launch local programs for security reasons, **the local `pythonRunner` service must be running on your client PC** (`http://127.0.0.1:4173/api/tools/python`).
   - *Tip: If you don't want to run a separate `pythonRunner` service on Windows, simply use the **Native Windows Desktop App (Option 1)**—everything is already built in.*
   - **How to start the `pythonRunner` service on Windows (1-click, no app window)**:
     1. Clone or place the repository locally on your PC (Node.js v20+ required).
     2. Double-click **`Start Python Runner.vbs`** (or run `.\start-python-runner.ps1` in PowerShell). The service runs invisibly in the background on port `4173` with `AUTO_SHUTDOWN=0` so it stays active.
     3. **Auto-start on Windows login**: Press `Win + R` → type `shell:startup` → place a shortcut to `Start Python Runner.vbs` in that folder.
     4. **Stop the service**: Double-click **`Stop Ollama Web Client.vbs`** (or run `.\stop-app.ps1`).
   - **How to start the `pythonRunner` service on macOS / Linux**:
     ```bash
     AUTO_SHUTDOWN=0 node server.mjs
     ```
   - **Allowing a public HTTPS domain (e.g. Synology Reverse Proxy)**:
     - By default, the local runner only accepts requests from `localhost`, private LAN IPs (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`), and local intranet hostnames.
     - If you open the web app via a public domain (e.g. `https://ollama.example.de`), allow that origin once permanently on your client PC:
       ```powershell
       [System.Environment]::SetEnvironmentVariable("PYTHON_RUNNER_ALLOWED_ORIGINS", "https://ollama.example.de", "User")
       ```
       *(Use comma-separated values for multiple domains, then restart the runner. `*` allows all origins, but is not recommended for security reasons.)*
   - You can also configure or reset a custom runner URL directly via the **PythonRunner** status chip in the sidebar footer (stored in `localStorage` under `ollama_python_runner_url`).

---

## 📁 Project Structure

```text
.
├── index.html                   # Main HTML layout & dialogs
├── server.mjs                   # Zero-dependency local production server + proxies
├── ollamaProxy.mjs              # Dynamic CORS & corporate HTTP(S) proxy for remote Ollama
├── pythonRunner.mjs             # Local Python tool execution (/api/tools/python) & folder picker (/api/tools/pick-folder)
├── vite.config.js               # Vite build config, dev proxy & pdfjs asset plugin
├── Dockerfile                   # Multi-stage Docker build (Node 20 build -> Node 20 runtime with server.mjs)
├── nginx.conf                   # Nginx SPA & caching configuration
├── start-app.ps1                # Windows desktop app launcher (Edge/Chrome --app)
├── stop-app.ps1                 # Windows local server stopper
├── start-python-runner.ps1      # Windows launcher for the local Python/Tool runner only (AUTO_SHUTDOWN=0)
├── start-app.command            # macOS desktop app launcher (Chrome/Edge --app or Safari)
├── stop-app.command             # macOS local server stopper
├── Ollama Web Client.vbs        # Windowless Windows launcher (server + app window)
├── Start Python Runner.vbs      # Windowless 1-click launcher for the local Python runner only
├── Stop Ollama Web Client.vbs   # Windowless Windows stopper for the local server/runner
├── create-desktop-shortcut.ps1  # Windows Desktop shortcut generator
├── desktop-win/                 # Native Windows Desktop App (.NET 8 + WebView2)
│   ├── OllamaWebClient.csproj   # .NET 8 project file (embeds dist.zip)
│   ├── Program.cs               # Entry point & single-instance guard
│   ├── MainForm.cs              # Native WebView2 window & FolderBrowserDialog
│   ├── LocalServer.cs           # Built-in HTTP server, /ollama-proxy & Python runner
│   └── build-desktop.ps1        # Build script for OllamaWebClient.exe
├── public/
│   ├── manifest.webmanifest     # PWA manifest
│   ├── sw.js                    # Service Worker (Network-First)
│   └── icons/                   # App icons (SVG, PNG, ICO)
├── scripts/
│   └── sync-tools.mjs           # Syncs tools/index.json & coding_tools_bundle.json from tools/*.json
├── src/
│   ├── main.js                  # Core app state, chat loop, tool calling & UI logic
│   ├── ollama.js                # Ollama REST API client with streaming & /v1/audio/speech support
│   ├── markdown.js              # Marked + DOMPurify + highlight.js + KaTeX renderer
│   ├── files.js                 # Image, text & PDF attachment processing (pdfjs-dist)
│   ├── crop.js                  # Interactive screenshot crop dialog
│   ├── pdfExport.js             # Vector PDF export via browser print layout
│   ├── toolStorage.js           # Tool persistence, versioning, validation & JSON import/export
│   ├── toolCatalog.js           # Online GitHub tool catalog & version comparison
│   ├── toolSandbox.js           # Isolated Web Worker (JS) & Python tool execution
│   ├── toolManagerUi.js         # Tool Manager, GitHub Catalog & visual Tool Editor UI
│   ├── serverStorage.js         # Server profile persistence, migration & JSON import/export
│   ├── serverManagerUi.js       # Server Manager, live status tester & Server Editor UI
│   ├── settingsStorage.js       # Settings profile persistence, migration & JSON import/export
│   ├── settingsManagerUi.js     # Settings Manager & Settings Profile Editor UI
│   ├── i18n.js                  # English & German translations
│   └── style.css                # Styling & print/PDF export styles
└── tools/                       # Versioned JSON tool definitions & catalog manifest (index.json)
```

---

## 🛠️ Tech Stack

- **[Vite](https://vitejs.dev/)** – Fast build tool and dev server
- **[marked](https://marked.js.org/)** & **[DOMPurify](https://github.com/cure53/DOMPurify)** – Safe Markdown rendering
- **[highlight.js](https://highlightjs.org/)** – Code syntax highlighting
- **[KaTeX](https://katex.org/)** – Fast LaTeX math typesetting
- **[pdf.js (`pdfjs-dist`)](https://mozilla.github.io/pdf.js/)** – Client-side PDF text extraction
- **Vanilla JavaScript (ES Modules)** & **CSS** – No heavy frontend framework overhead
