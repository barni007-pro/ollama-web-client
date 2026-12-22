# Ollama Web Client v1.8.0

## Highlights

### Text-to-Speech (Speech Output) Support
Added full support for Ollama's local speech generation models (such as `lfm3-audio` or `phonon`) via the OpenAI-compatible `/v1/audio/speech` API.

- **Automatic Capability & Voice Detection**: When a selected model reports `"speech"` in `/api/show` (`capabilities`), a new **SPEECH** checkbox and an inline **voice selector** dropdown automatically appear in the sidebar.
- **Dynamic Voice List**: Populates all available voices directly from the model's `"voices"` array in `/api/show` (with `"default"` fallback). Both the enabled state and chosen voice are remembered per model in `localStorage`. For speech-only models (without `"completion"`), speech mode is enabled by default.
- **Prompt-to-Speech Generation**: When **SPEECH** is enabled, the prompt text is sent as `"input"` together with the selected `"voice"` to `POST /v1/audio/speech` (`response_format: "wav"`), including abort support via the Stop button and structured Debug Panel logging.
- **In-Chat Audio Player & WAV Download**: Generated audio is rendered inside the assistant message bubble with an HTML5 `<audio controls>` player, voice badge, file size indicator, and a one-click `.wav` download button.
- **Streaming WAV Header Normalization**: Automatically patches placeholder RIFF/`data` chunk sizes (`0` / `0xFFFFFFFF`) returned by streaming WAV responses so browser duration display, seeking, and downloaded `.wav` files work reliably across players.
- **Chat History & Export Integration**: Audio responses are preserved in JSON chat save/load (with graceful `localStorage` quota fallback) and cleanly represented in Markdown and PDF exports.

## Improvements & Fixes

- **Proxy Support for `/v1/*` Endpoints**: Extended both the Node.js proxy (`ollamaProxy.mjs`) and the Windows desktop app's embedded server (`desktop-win/LocalServer.cs`) to forward `/v1/...` paths in addition to `/api/...`, enabling remote and local proxied requests to `/v1/audio/speech`.
- **Model Capability Chip**: Added a dedicated `🗣️` icon for the `speech` capability chip in the model info section.
- **Welcome Screen GitHub Link**: Added a direct link to the GitHub repository (`https://github.com/barni007-pro/ollama-web-client`) on the welcome page.
- **Localization**: Added German and English translations for all new Speech UI labels, tooltips, status indicators, and error messages.

## Windows Desktop App

- Updated embedded frontend bundle (`dist.zip`) and compiled `OllamaWebClient.exe` for **v1.8.0**.
