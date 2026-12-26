# Ollama Web Client v1.9.0

## Highlights

### Model Information Dialog (`/api/show`)
Added a dedicated model inspector directly accessible from the sidebar to inspect full `/api/show` metadata for the currently selected model:

- **Sidebar Info Button**: Added an info icon button right next to the reload button in the **Model** section (automatically disabled when no model is selected).
- **Interactive Collapsible JSON Tree**: Renders the complete `/api/show` response as an expandable/collapsible tree with syntax coloring for keys, strings, numbers, booleans, and `null`. Long or multi-line fields (such as `license`, `modelfile`, and `template`) fold cleanly with previews and character counts.
- **Quick Controls**: Includes **Expand all**, **Collapse all**, **Copy JSON**, and **Refresh** actions—showing cached model details immediately when opening while allowing on-demand live reloads.

### Expanded Settings Parameters, Sliders & Profile Duplication
Significantly upgraded the Settings Manager and Editor for finer control over Ollama `/api/chat` requests:

- **5 New Ollama Model Parameters**:
  - **`repeat_penalty`** (`0–2`, default `1.1`, step `0.05`): Penalizes repeating tokens and phrases.
  - **`repeat_last_n`** (integer, `min: -1`, default `64`): Lookback window for `repeat_penalty` (`0` = disabled, `-1` = full `num_ctx`).
  - **`frequency_penalty`** (`-2–2`, default `0`, step `0.1`): Penalizes tokens proportionally to how frequently they have appeared so far.
  - **`seed`** (integer, `min: 0`, default `0`): Fixed random seed for reproducible outputs (`0` = random).
  - **`stop`** (multi-line input, one sequence per line): Custom stop sequences passed as `string[]` to `options.stop`.
- **Range Sliders for Bounded Parameters**: Converted `top_p`, `min_p`, `repeat_penalty`, `presence_penalty`, and `frequency_penalty` to range sliders with live tabular-numeric value readouts and accent styling, while keeping unbounded integer fields and `Max Tool Calls` as numeric inputs.
- **Duplicate Settings Profiles**: Added a **Duplicate** button to every settings profile card that opens the editor pre-filled with all parameters from the chosen profile and a unique auto-numbered copy name, making it easy to create variations without modifying the original.

### English Tool Definitions (`v1.2.0`) & Web Search Renaming
Improved tool-calling reliability across LLMs and clarified web search tool names:

- **English Tool Schemas & Hints (`v1.2.0`)**: Translated all 17 built-in tool descriptions, parameter schemas, `systemHint` entries, tool error/status outputs, and the dynamic workspace system prompt hint into English. Bumped all tools to **`toolVersion: 1.2.0`** and synchronized `tools/index.json` and `tools/coding_tools_bundle.json`.
- **Renamed Web Search Tools**:
  - `web_search` → **`web_search_tavily_searxng`** (`tools/web_search_tavily_searxng.json`)
  - `web_search_google_jina` → **`web_search_serper_jina`** (`tools/web_search_serper_jina.json`), with cleaner description *"Web and news search (supports Serper.dev/Google, Jina Search, and Wikipedia as fallback)."*
  - Kept internal catalog IDs (`web_search_v1`, `web_search_google_jina_v1`) stable so existing installations update seamlessly from the online catalog.

## Improvements & Fixes

- **Cleaner Settings Editor**: Removed redundant inline hint texts below `num_ctx`, `keep_alive`, and `Max Tool Calls` (already covered by interactive `?` tooltips) and simplified the `num_predict (Max Tokens)` label to `num_predict`.
- **Full Parameter Names & Multi-Line Sidebar Preview**: Replaced parameter abbreviations (`temp`, `ctx`, `keep`, `max`, `draft`) with full parameter names in profile summaries and enabled multi-line wrapping in the sidebar settings preview (matching the model info display).
- **Refreshed Send Button Icon**: Replaced the composer's Send icon with a larger, rounded upward arrow outline icon.
- **Documentation & Localization**: Added complete German and English translations for all new settings, tooltips, profile duplication, and the Model Information dialog, and updated `README.md`, `README_DE.md`, and screenshots.

## Windows Desktop App

- Updated embedded frontend bundle (`dist.zip`) and compiled `OllamaWebClient.exe` for **v1.9.0**.
