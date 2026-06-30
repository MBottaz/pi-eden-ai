# pi-eden-ai 🧠

> **Eden AI provider extension for [pi.dev](https://pi.dev) — auto-discovers 700+ models, interactive API key setup, and seamless error recovery.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Eden AI is an OpenAI SDK-compatible API gateway that provides a single endpoint
to **700+ models** across ~25 providers (OpenAI, Anthropic, Google, DeepSeek,
xAI, Amazon, Mistral, Together AI, DeepInfra, and more).

This extension adds Eden AI to pi.dev as a first-class provider:

- **Auto-discovery** — All 709+ models are fetched from Eden AI at startup
- **API key management** — Set your key interactively from within pi via `/eden-key`
- **Smart defaults** — Pricing, context windows, reasoning support, and input
  modalities are mapped automatically from Eden AI's model metadata
- **Error recovery** — FastAPI-style overflow errors are normalized so pi's
  auto-compaction kicks in when context is exceeded
- **Offline fallback** — A curated set of 7 popular models (GPT-5.5, Claude
  Sonnet 4.6, Gemini 3.5 Flash, etc.) is used when the API is unreachable

---

## 📦 Directory Tree

```
pi-eden-ai/
├── src/
│   └── index.ts              # Extension entry point — the whole extension
├── README.md                 # This file — installation & usage guide
├── LICENSE                   # MIT License
└── .gitignore                # Git ignore rules
```

### File Descriptions

| File | What it does |
|------|--------------|
| `src/index.ts` | **Main extension** (~12 KB). Async factory that fetches models from `GET /v3/models`, registers the provider with `api: "openai-completions"`, adds the `/eden-key` command for API key entry, and normalizes FastAPI error responses for context overflow recovery. |
| `README.md` | This file — installation instructions, usage guide, configuration reference, and architecture notes. |
| `LICENSE` | MIT License — free to use, modify, and distribute. |
| `.gitignore` | Ignores `node_modules/`, `dist/`, `.DS_Store`, and log files. |

---

## 🚀 Installation

### Prerequisites

- [pi.dev](https://pi.dev) installed (`npm install -g @earendil-works/pi-coding-agent`)
- An [Eden AI](https://www.edenai.run) account with an API key

### Option 1: Quick Install (copy to extensions directory)

```bash
# Clone the repo
git clone https://github.com/PoloNord/pi-eden-ai.git
cd pi-eden-ai

# Copy the extension into pi's global extensions directory
mkdir -p ~/.pi/agent/extensions/eden-ai
cp src/index.ts ~/.pi/agent/extensions/eden-ai/index.ts
```

### Option 2: Symlink (auto-updates on pull)

```bash
git clone https://github.com/PoloNord/pi-eden-ai.git
ln -s "$(pwd)/pi-eden-ai/src/index.ts" ~/.pi/agent/extensions/eden-ai/index.ts
```

### Option 3: Direct (from anywhere with `-e`)

```bash
git clone https://github.com/PoloNord/pi-eden-ai.git
pi -e ./pi-eden-ai/src/index.ts
```

After installing, restart pi (or run `/reload` inside pi).

---

## 🔑 Usage

### 1. Set your API key

From inside pi:

```bash
# Interactive prompt — paste your key when asked
/eden-key

# Or inline (replace sk-xxx... with your key)
/eden-key sk-your-eden-ai-api-key
```

This writes the key to `~/.pi/agent/auth.json` so it persists across
sessions. Alternatively, set the `EDEN_AI_API_KEY` environment variable.

### 2. Select a model

```bash
/model eden-ai/
```

Pi's model selector will show all discovered models prefixed with `eden-ai/`.
Start typing to filter, e.g. `/model eden-ai/gpt-5.5`.

**Popular models:**

| pi Model ID | Smart default settings |
|-------------|----------------------|
| `eden-ai/openai/gpt-5.5` | 1.05M ctx, reasoning ✅, text+image |
| `eden-ai/openai/gpt-5.4-mini` | 400K ctx, reasoning ✅, text+image |
| `eden-ai/anthropic/claude-sonnet-4-6` | 1M ctx, reasoning ✅, text+image |
| `eden-ai/google/gemini-3.5-flash` | 1M ctx, reasoning ✅, text+image |
| `eden-ai/deepseek/deepseek-v4-pro` | 1M ctx, reasoning ✅, text |
| `eden-ai/deepseek/deepseek-v4-flash` | 1M ctx, reasoning ✅, text |

### 3. Use it

Just start chatting — pi uses your selected model automatically.

### 4. CLI one-liner

```bash
pi --api-key "eden-ai:sk-xxx..." -m "eden-ai/openai/gpt-5.5" "Explain quantum computing"
```

---

## ⚙️ How It Works

### Startup Flow

```
pi starts
  │
  ├─► Extension factory (async)
  │     ├─► Fetch GET https://api.edenai.run/v3/models
  │     ├─► Parse 709+ models, convert pricing & capabilities
  │     ├─► Register pi.registerProvider("eden-ai", ...)
  │     │     ├─ baseUrl: https://api.edenai.run/v3
  │     │     ├─ api: "openai-completions"
  │     │     ├─ 709 models with per-model pricing & context windows
  │     │     └─ compat: supportsDeveloperRole=false, etc.
  │     └─► Register /eden-key command
  │
  ├─► session_start — models ready for selection
  └─► User selects eden-ai/<model-id> and starts chatting
```

### Provider Configuration

| Setting | Value | Rationale |
|---------|-------|-----------|
| `api` | `"openai-completions"` | Eden AI speaks OpenAI Chat Completions format |
| `supportsDeveloperRole` | `false` | Sends `role: "system"` — Eden AI maps it per provider |
| `supportsReasoningEffort` | `true` | Eden AI passes `reasoning_effort` to supported upstreams |
| `maxTokensField` | `"max_tokens"` | Standard OpenAI-compatible field |
| `supportsStore` | `false` | Eden AI doesn't support the `store` parameter |

### Model Discovery Details

For each model from Eden AI, the extension maps:

| Eden AI field | pi model field | Conversion |
|---------------|----------------|------------|
| `id` | `id` | Used as-is |
| `model_name` | `name` | Used as-is |
| `pricing.input_cost_per_token` | `cost.input` | × 1,000,000 |
| `pricing.output_cost_per_token` | `cost.output` | × 1,000,000 |
| `pricing.cache_read_input_token_cost` | `cost.cacheRead` | × 1,000,000 |
| `pricing.cache_creation_input_token_cost` | `cost.cacheWrite` | × 1,000,000 |
| `context_length` | `contextWindow` | Defaults to 128K if absent |
| `capabilities.supports_reasoning` | `reasoning` | `true` / `false` |
| `capabilities.input_modalities` | `input` | `["text"]` or `["text","image"]` |
| — | `maxTokens` | `min(65536, ctx/10)` for reasoning, `min(32768, ctx/10)` otherwise |

### Error Normalization

Eden AI returns errors in FastAPI format:
```json
{"detail":"maximum context length exceeded"}
```

The extension's `message_end` handler detects overflow patterns and rewrites
them to `context_length_exceeded: ...`. Pi's built-in compaction recovery
then kicks in automatically: it drops the failed message, compacts the
conversation, and retries once.

Overflow patterns detected:
- `maximum context length` / `context length exceeded`
- `too many tokens` / `token limit`
- `context_length_exceeded` / `input too long`
- `exceed.*max.*token` / `exceed.*context` / `request too large`

### Offline Fallback

If the Eden AI API is unreachable (no internet, DNS issues, rate limiting),
the extension falls back to a curated list of 7 popular models:

| Model | Context | Pricing (in/out per M) |
|-------|---------|----------------------|
| GPT-5.5 | 1,050,000 | $5 / $30 |
| GPT-5.4 Mini | 400,000 | $0.75 / $4.50 |
| Claude Sonnet 4.6 | 1,000,000 | $3 / $15 |
| Gemini 3.5 Flash | 1,048,576 | $1.50 / $9 |
| GLM-5.2 | 262,144 | $1.40 / $4.40 |
| DeepSeek V4 Pro | 1,048,576 | $0.435 / $0.87 |
| DeepSeek V4 Flash | 1,048,576 | $0.14 / $0.28 |

---

## 🔧 Development

```bash
# Clone
git clone https://github.com/PoloNord/pi-eden-ai.git
cd pi-eden-ai

# Test with pi directly
pi --extension ./src/index.ts -m "eden-ai/openai/gpt-5.5" "Hello"

# Or symlink for continuous use
ln -s "$(pwd)/src/index.ts" ~/.pi/agent/extensions/eden-ai/index.ts
pi
```

### Modifying

The extension is a single TypeScript file. Pi loads it via [jiti](https://github.com/unjs/jiti),
so no compilation step is needed. Edit `src/index.ts`, then run `/reload`
inside pi to pick up changes.

### Publishing

1. Bump the version tag (optional)
2. Push to GitHub
3. Users can install via `pi install git:github.com/PoloNord/pi-eden-ai` (future pi feature)

---

## 🧩 Compatibility

| pi Feature | Supported? |
|------------|------------|
| Streaming | ✅ (via `openai-completions`) |
| Reasoning / extended thinking | ✅ (when supported by the model) |
| Tool calling / function calling | ✅ (when supported by the model) |
| Vision (image input) | ✅ (when supported by the model) |
| Multi-modal (audio, video) | ❌ (pi only supports text+image) |
| Prompt caching | ✅ (Eden AI handles via standard OpenAI caching) |
| `/model` selection | ✅ |
| `pi --list-models` | ✅ |
| Context overflow recovery | ✅ (via error normalization) |

---

## 📄 License

MIT — see [LICENSE](LICENSE).

---

## 🙏 Acknowledgements

- [Eden AI](https://www.edenai.run) for the excellent API gateway
- [pi.dev](https://pi.dev) for the extensible provider architecture