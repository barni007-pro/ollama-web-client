# Ollama Web Client v1.8.2

## Highlights

### New Model Parameters: `min_p` & `presence_penalty`
Added two additional Ollama sampling and repetition control parameters to Settings profiles:

- **`min_p`** (`0.0–1.0`, default `0.05`, step `0.01`): Filters out tokens below a minimum probability relative to the most likely token.
- **`presence_penalty`** (`-2.0–2.0`, default `0.0`, step `0.1`): Penalizes tokens that have already appeared in the conversation to encourage new topics and reduce repetition.
- **Full Profile Integration**: Both parameters support enable/disable checkboxes, validation and clamping, profile summaries, JSON import/export, and automatic backward-compatible normalization for existing saved profiles, and are sent in `options` to `/api/chat` when enabled.

### Parameter Tooltips in Settings Editor
Added interactive help tooltips for all 12 settings parameters (`temperature`, `top_p`, `top_k`, `min_p`, `presence_penalty`, `num_ctx`, `num_keep`, `num_predict`, `draft_num_predict`, `System-Prompt`, `keep_alive`, and `Max Tool Calls`):

- **Dedicated `?` Help Badges & Label Hover**: Hovering over a parameter label or its `?` badge, focusing via keyboard, or clicking/tapping `?` shows a concise explanation of what the parameter controls.
- **Unclipped Dialog Positioning**: Tooltips render in the top layer of the Settings dialog with automatic viewport/top-bottom placement so they are never clipped by the scrollable form container.
- **Localization**: Added complete German and English explanations for every parameter in `src/i18n.js`.

## Improvements & Fixes

- **Accurate Model Maximum Context Length (`*.context_length`)**: Fixed model detail parsing in `src/main.js` so the sidebar displays the model's actual maximum context window from `info.model_info` instead of falling back to the server's `serving_context_length` for non-Llama/non-Qwen3 architectures. It now resolves `<general.architecture>.context_length` first, then any `*.context_length` key (prioritizing primary architecture keys over nested keys), and only falls back to `serving_context_length` when no model metadata entry is available.

## Windows Desktop App

- Updated embedded frontend bundle (`dist.zip`) and compiled `OllamaWebClient.exe` for **v1.8.2**.
