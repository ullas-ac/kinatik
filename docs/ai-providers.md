# AI Model Providers

Configure all LLM endpoints in **Account → AI Models** (`POST /api/providers`). Multiple models sharing the same API endpoint are grouped visually by host while remaining independently selectable per Agent node.

![Account AI Models Configuration](/screenshots/09-account-providers.png)

---

## Supported Providers & Presets

| Preset | `kind` | Base URL | Example Model ID | Official Key / Docs Portal |
| :--- | :--- | :--- | :--- | :--- |
| **OpenAI** | `openai` | `https://api.openai.com/v1` | `gpt-4o-mini` | [OpenAI API Keys](https://platform.openai.com/api-keys) · [Docs](https://platform.openai.com/docs/overview) |
| **Anthropic** | `anthropic` | `https://api.anthropic.com/v1` | `claude-3-7-sonnet-latest` | [Anthropic Console](https://console.anthropic.com/settings/keys) · [Docs](https://docs.anthropic.com/) |
| **Google Gemini** | `gemini` | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.5-flash` | [Google AI Studio](https://aistudio.google.com/apikey) · [Docs](https://ai.google.dev/gemini-api/docs) |
| **NVIDIA NIM** | `custom` | `https://integrate.api.nvidia.com/v1` | `nvidia/nemotron-3-ultra-550b-a55b` | [NVIDIA Build](https://build.nvidia.com/) · [NIM Docs](https://docs.nvidia.com/nim/) |
| **OpenRouter** | `openrouter` | `https://openrouter.ai/api/v1` | `anthropic/claude-3.7-sonnet` | [OpenRouter Keys](https://openrouter.ai/keys) · [Docs](https://openrouter.ai/docs) |
| **Ollama Local** | `ollama` | `http://127.0.0.1:11434/v1` | `llama3.2` | [Ollama Download](https://ollama.com/) · [API Docs](https://github.com/ollama/ollama/blob/main/docs/api.md) |
| **Custom OpenAI-Compatible** | `custom` | Custom URL | Any model ID | Point to vLLM, LM Studio, LiteLLM, Groq, Together, DeepSeek, etc. |

---

## Adding & Testing a Provider

1. Navigate to **Account → AI Models**.
2. Click a preset pill (for example **NVIDIA NIM**, **OpenAI**, or **Google Gemini**) or select **Custom Model**.
3. Paste your API key (leave empty for unauthenticated local **Ollama**).
4. Optionally click **Fetch Models** (`POST /api/providers/models`) to query the endpoint's `/models` catalog directly into a dropdown:
   - Automatically strips trailing `/chat/completions` if pasted into Base URL.
   - Preserves vendor-namespaced slugs such as `nvidia/nemotron-3-ultra-550b-a55b` or `anthropic/claude-3.7-sonnet`.
5. Click **Test Connection** (`POST /api/providers/test`) to send a live test completion before saving, or **Save Model**.
6. Click **Edit** on any saved model card to reveal/update its stored key (`GET /api/providers/:id`, Admin-only), clone an existing endpoint's key into another model ID (`cloneKeyFromProviderId`), or promote it to **Default**.

---

## Provider-Specific Runtime Behavior

### Anthropic Prompt Caching
Kinatik automatically inserts `cache_control: { type: 'ephemeral' }` breakpoints on both the system prompt block and the last tool definition (`providers.ts`), minimizing repeated input token charges across multi-turn tool calls (`cache_read_input_tokens` is recorded in run telemetry).

### Google Gemini Schema Sanitization
Gemini's `functionDeclarations` API rejects several JSON Schema draft keywords emitted by MCP servers. Before dispatching tools to Gemini, `sanitizeSchemaForGemini()` recursively strips `exclusiveMinimum`, `exclusiveMaximum`, `additionalProperties`, `$schema`, `default`, `title`, and non-OpenAPI keys so strict MCP servers (GitHub, Playwright, Postgres, Supabase) execute cleanly without HTTP 400 validation errors.

### Native Image Generation Support (`generate_image`)
When an Agent calls the built-in `generate_image` tool:
- **OpenAI / Custom `/images/generations`**: Calls `/images/generations` (`gpt-image-1` or `dall-e-3` fallback).
- **Google Gemini**: Routes automatically to Gemini image-capable models (`gemini-2.5-flash-image` / `imagen-3.0`).
- **OpenRouter**: Sends chat completions with `modalities: ['image', 'text']`.
- **Anthropic / Ollama / text-only Custom**: Explicitly returns `IMAGE_GENERATION_NOT_SUPPORTED` so the Agent reports unavailability instead of silently writing Python/Pillow drawing scripts.

### Per-Agent Generation Parameters
Each Agent block in **Inspector → Config** lets you tune:
- **Temperature** (`0.0 – 2.0`, optional; unset uses provider default)
- **Top P** (`0.0 – 1.0`)
- **Max Output Tokens** (`128 – 65536`)
- **Max AI Tool Turns** (`1 – 16`, caps multi-turn LLM↔MCP round-trips per step)
