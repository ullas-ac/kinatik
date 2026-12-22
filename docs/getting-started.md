# Installation, CLI & Workspace

Kinatik runs locally as a single Node.js HTTP/SSE daemon backed by SQLite (`node:sqlite`), serving the React Workflow Studio at `http://127.0.0.1:4180`.

## System Requirements

- **Node.js `>=22.5.0`** (required for built-in `node:sqlite`, global `WebSocket`, and native `fetch`)
- **macOS, Linux, or Windows**
- Optional: `npx` (bundled with Node.js) for 1-click Marketplace `stdio` MCP connectors

## Installation Methods

### Option A: Run Directly or Install via npm

```bash
# Run without global installation
npx kinatik start --open

# Or install the CLI globally
npm install -g kinatik
kinatik start --open
```

### Option B: Build & Run from Git Source

```bash
git clone https://github.com/ullas-ac/kinatik.git
cd kinatik
npm install
npm run build
node ./bin/kinatik.js start --open
```

For active local development with hot module reload:

```bash
# Terminal 1: Fastify API + triggers watcher
npm run dev:server

# Terminal 2: Vite React dev client
npm run dev:client
```

---

## CLI Reference (`kinatik`)

| Command | Flags | Behavior |
| :--- | :--- | :--- |
| `kinatik init` | — | Creates `~/.kinatic/kinatik.db`, runs schema migrations, and seeds functional node primitives (prebuilt agents & trigger presets) |
| `kinatik start` | `-p, --port <number>` (default `4180`), `--host <string>` (default `127.0.0.1`), `--open` | Starts the Fastify HTTP/SSE server, resumes paired WhatsApp/Slack/IMAP listeners, schedules `croner` jobs, and serves Studio |
| `kinatik status` | `-p, --port <number>` (`4180`), `--host <string>` (`127.0.0.1`) | Queries `GET /api/health` and prints active background schedule count |
| `kinatik export <flowId> [outFile]` | — | Exports portable `kinatic/v1` JSON to `outFile` or stdout (strips any per-node `apiKeyOverride`) |
| `kinatik import <file>` | — | Validates graph invariants and imports a flow JSON file into SQLite as a new `draft` flow |

---

## Workspace Storage & Auto-Migration

By default, all runtime state lives under `~/.kinatic/`:

```text
~/.kinatic/
├── kinatik.db         # SQLite WAL database (flows, providers, users, sessions, runs, connectors)
├── assets/            # Uploaded input attachments & AI-generated output assets (up to 25 MB/file)
└── whatsapp-auth/     # Baileys multi-file WhatsApp Linked Device encryption keys
```

### Legacy Workspace Auto-Migration

On startup, `getKinaticHome()` checks if `~/.kinatic` exists. If not, it non-destructively copies `~/.kuroflow` (renaming `kuroflow.db*` to `kinatic.db*`, preserving `assets/` and `whatsapp-auth/`) so existing workflows, credentials, and integrations stay intact.

### Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `4180` | Server port when running `npm run dev:server` |
| `HOST` | `127.0.0.1` | Bind interface when running `npm run dev:server` |
| `KINATIK_HOME` | `~/.kinatic` | Override base directory for DB, assets, and WhatsApp session (`KUROFLOW_HOME` supported as fallback) |
| `KINATIK_DB_PATH` | `~/.kinatic/kinatik.db` | Override SQLite database path (`:memory:` supported for ephemeral tests) |
| `KINATIK_ASSETS_DIR` | `~/.kinatic/assets` | Override binary attachment & image output storage directory |
| `KINATIK_GOOGLE_OAUTH_CLIENT_ID` | — | Optional preconfigured Google OAuth 2.0 Client ID for Email integration |
| `KINATIK_GOOGLE_OAUTH_CLIENT_SECRET` | — | Optional Google OAuth Client Secret (only if using a Web Application client) |
| `KINATIK_MICROSOFT_OAUTH_CLIENT_ID` | — | Optional Microsoft Azure Application (client) ID for Outlook/M365 OAuth 2.0 |
| `KINATIK_MICROSOFT_OAUTH_CLIENT_SECRET` | — | Optional Microsoft Azure Client Secret |

---

## First Boot Walkthrough

1. Start Kinatik and open `http://127.0.0.1:4180`.
2. Create your initial workspace account on the **Create Account** screen — self-signup accounts start with **Admin** access.

![Kinatik Sign Up & Sign In Screen](/screenshots/01-auth-signup.png)

3. You land on the **Flows** overview, ready to create, import, inspect analytics, or open workflows in Studio.

![Kinatik Flows Overview](/screenshots/02-flows-overview.png)
