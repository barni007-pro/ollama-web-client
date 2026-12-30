# Ollama Web Client v1.9.4

## Highlights

### Reliable Local Python Interpreter Detection & Windows Store Alias Fix
Resolved an issue on Windows where the **PythonRunner** status check (`GET /api/tools/python`) reported Python as reachable (via `py -3`), while executing Python tools (`POST /api/tools/python`) failed with the Microsoft Store App Execution Alias error (*"Python wurde nicht gefunden / Python was not found"*):

- **Consistent Interpreter Caching (`pythonRunner.mjs`, `desktop-win/LocalServer.cs`)**: The working Python candidate discovered during probing (e.g., `py -3` or a custom `PYTHON_BIN`) is now cached (scoped to the configured `PYTHON_BIN` environment variable) and reused as the primary candidate for tool execution. If no status check ran beforehand, execution probes once automatically to select a verified interpreter.
- **Windows Store Stub Detection (`Exit Code 9009`)**: Explicitly detects the `%LOCALAPPDATA%\Microsoft\WindowsApps\python.exe` stub during execution, invalidates the cache, and automatically falls back to the next available candidate (`py -3` / `python3`) instead of surfacing the localized Store stub error.
- **Stricter Version Probing**: Tightened `--version` validation to match `^Python\s+\d` so localized error output from placeholder aliases can never be mistaken for a valid Python interpreter.

## Windows Desktop App

- Updated embedded frontend bundle (`dist.zip`), applied the Python interpreter resolution and Windows Store alias fallback fix to `desktop-win/LocalServer.cs`, bumped `.csproj` and Inno Setup script (`OllamaWebClient.iss`), and compiled `OllamaWebClient.exe` for **v1.9.4**.
