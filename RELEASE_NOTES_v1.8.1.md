# Ollama Web Client v1.8.1

## Highlights

### PythonRunner Status Chip & Setup Dialog
Added a live status indicator chip right next to the app version in the sidebar that shows whether the local PythonRunner and Python 3 are available, paired with an interactive info and setup dialog.

- **Green / Red Status Chip**: Displays an at-a-glance status pill (`PythonRunner`) next to the app version in the sidebar footer—green when the runner is reachable and Python 3 is ready, red when the runner is unreachable or Python 3 is missing, and a neutral checking state during startup.
- **Health & Python Version Check (`GET /api/tools/python`)**: Added a dedicated `GET` health endpoint to both the Node.js runner (`pythonRunner.mjs`, used by `server.mjs` and Vite) and the native Windows desktop app's embedded server (`desktop-win/LocalServer.cs`). It verifies local Python availability (`PYTHON_BIN`, `python`, `py -3`, `python3`) and reports the detected Python version, with automatic fallback compatibility for older runners returning HTTP `405`.
- **Interactive Info & Setup Dialog**: Clicking the chip opens a modal dialog explaining what the PythonRunner is used for (local Python/coding tools and the native folder picker vs. in-browser JavaScript tools), live status and endpoint/error details, a manual **Recheck** button, and step-by-step setup instructions for:
  - Native Windows Desktop App (`OllamaWebClient.exe`)
  - Web/Docker/NAS usage with the Windows background service (`Start Python Runner.vbs` / `start-python-runner.ps1` and autostart tip)
  - Local Node.js server (`AUTO_SHUTDOWN=0 node server.mjs`)
  - Custom HTTPS domain CORS configuration (`PYTHON_RUNNER_ALLOWED_ORIGINS`)
- **Custom Runner URL Configuration**: Users can now optionally configure or reset a custom PythonRunner URL (`localStorage` key `ollama_python_runner_url`) directly inside the dialog and recheck immediately.

## Improvements & Fixes

- **CORS Support for `GET` Health Probes**: Updated `pythonRunner.mjs` CORS headers to allow `GET, POST, OPTIONS` and return `Cache-Control: no-store` on health checks.
- **Localization**: Added full German and English translations for the status chip, tooltips, live status messages, setup instructions, and custom URL controls.

## Windows Desktop App

- Updated embedded frontend bundle (`dist.zip`) and compiled `OllamaWebClient.exe` for **v1.8.1**.
