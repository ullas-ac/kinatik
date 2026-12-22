

https://github.com/user-attachments/assets/19808524-545c-4d2a-bdf0-2a29ee638691

<p align="center">
  <img src="./public/kinatik-logo-192.png" alt="Kinatik" width="88" height="88" />
</p>

<h1 align="center">Kinatik</h1>
<p align="center">
  <a href="https://ullas-ac.github.io/kinatik/">📖 Documentation</a> ·
  <a href="https://github.com/ullas-ac/kinatik#readme">▶ Watch the demo video on GitHub</a>
</p>

<p align="center">
  Local-first, minimal agentic workflow studio and execution CLI built with Fastify, React, React Flow, and Node.js (<code>&gt;=22.5.0</code>, built-in <code>node:sqlite</code>).
</p>

Design multi-agent workflows visually, connect MCP servers with per-node tool allowlists, wire conditional **Agent → Agent Feedback Loops**, attach arbitrary files via drag-and-drop, import Markdown (`.md`) skills from local files or GitHub, trigger runs via WhatsApp/Teams/Slack/Email/Schedules/HTTP, and track exact per-run token usage locally on your machine.

---

## Key Features

- **Visual Studio (`http://127.0.0.1:4180`)**: Spatial drag-and-drop canvas powered by `@xyflow/react` with Dark/Light modes, live execution spinners, bottom terminal logs drawer, and 8-port node connection validation.
- **Multi-Provider AI Runtime**: Connect OpenAI, Google Gemini, Anthropic (with prompt caching), Local Ollama, OpenRouter, or custom OpenAI-compatible endpoints (e.g., NVIDIA NIM) from **Account → AI Models**.
- **Conditional Agent Feedback Loops (`FEEDBACK`)**: Wire downstream verifier/tester Agents back to earlier builder Agents; reviewers evaluate upstream output and dynamically emit `[FEEDBACK_NEEDED]` to trigger targeted rework rounds or approve execution downstream.
- **Built-in Agent Capabilities (Zero Python Required)**:
  - `terminal_exec`: Local shell/file tool execution with AbortSignal stop support.
  - `generate_image`: Native AI image generation using the Agent's connected provider (reports `IMAGE_GENERATION_NOT_SUPPORTED` cleanly when unavailable instead of falling back to Python scripts).
- **Scoped MCP Connectors & 1-Click Marketplace**: Install connectors (`YouTube Transcript`, `Context7`, `GitHub`, `Postgres`, `Docker`, `Google Drive`, `Discord`, `Jira`, `Supabase`, etc.), sync `mcp_config.json`, discover live tools, and toggle per-node `enabledTools` allowlists to minimize token consumption.
- **Multimodal & Generic File Attachments + Output Delivery**: Drag-and-drop any file (PDFs, docs, code, spreadsheets, archives, audio, video, images) onto the canvas or **Attach** rail (filename boxes only, no preview clutter), and deliver output assets via WhatsApp/Email or download directly in Studio.
- **Markdown (`.md`) Skills**: Create `.md` skills, upload local `.md` files, or pull `.md` files from public/private GitHub URLs.
- **Production Triggers**:
  - **WhatsApp (Linked Device QR / Cloud API)**, **Microsoft Teams**, and **Slack (Socket Mode)** with message pattern matching and `YES` confirmation gating.
  - **Email (IMAP/SMTP)** with multi-rule filtering (zero confirmation required).
  - **Schedules (`croner`)** & **Local API Hooks (`POST /api/hooks/:slug`)** with optional API key auth and workspace RBAC (`Admin` / `Editor` / `Readonly`).
- **Per-Flow Token Analytics**: Run-by-run Input, Output, Cached, Reasoning, LLM Turns, and tool usage ledger scoped strictly to each workflow.

---

## Requirements

- **Node.js `>=22.5.0`** (uses built-in `node:sqlite`)

---

## Quick Start

```bash
npm install -g kinatik
kinatik init                  # Initialize ~/.kinatik/kinatik.db
kinatik start --open          # Launch daemon on http://127.0.0.1:4180
kinatik status                # Verify /api/health
kinatik export <flowId>       # Export flow JSON (secrets stripped)
```

No install? Run it once with `npx kinatik start --open`. Works on macOS, Linux and Windows.

---

## Development & Testing

```bash
# Contributors only: clone the repo, then install and build
git clone https://github.com/ullas-ac/kinatik.git && cd kinatik
npm install
npm run build
node ./bin/kinatik.js start --open


# Run server watcher & Vite dev client in separate terminals
npm run dev:server
npm run dev:client

# Typecheck, build production bundles, and run automated test suite
npx tsc --noEmit && npm run build && npm test
```

---

## License

Licensed under the **Functional Source License, Version 1.1, ALv2 Future License (`FSL-1.1-ALv2`)** — see [LICENSE](./LICENSE).

Free for personal, internal business, research, educational, and self-hosted use; prohibits third-party competing commercial SaaS hosting for 2 years, after which each release automatically converts to **Apache-2.0**.
