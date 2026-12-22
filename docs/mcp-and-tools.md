# MCP Connectors & Built-In Tools

Kinatik supports local zero-Python built-in Agent tools, 23 curated Marketplace connectors, custom `mcpServers` configurations (`stdio` and Streamable HTTP), and per-node tool allowlists to prevent unused tool schemas from wasting input tokens.

![Connections Marketplace](/screenshots/06-connections-marketplace.png)

---

## Built-In Agent Tools (Per-Agent Toggle)

In **Inspector → Connectors**, every Agent can enable or disable lightweight built-in tools without attaching external MCP servers:

| Built-In Tool | Schema Overhead | Capabilities & Implementation |
| :--- | :--- | :--- |
| **`terminal_exec`** | ~65 tokens | Executes shell commands directly via Node `spawn` (`30s` timeout, `AbortSignal` support on **Stop**, bounded stdout/stderr). Agents can create, read, rename files, run `git`, `node`, `npm`, or CLI scripts directly. |
| **`generate_image`** | ~80 tokens | Generates PNG/JPEG images directly using the Agent's connected AI provider (OpenAI `gpt-image-1`/`dall-e-3`, Google Gemini `gemini-2.5-flash-image`/`imagen-3.0`, OpenRouter, or custom `/images/generations`) and saves assets to `~/.kinatic/assets`. Unsupported providers return `IMAGE_GENERATION_NOT_SUPPORTED` instead of invoking Python/Pillow. |

---

## Curated Connector Marketplace

Open **Connections → Marketplace** to install connectors in one click (`POST /api/connections/mcp/install`):

### Instant Connectors (Zero Credentials Required)

| Connector | Server Name | Package (`npx -y`) | Official Link |
| :--- | :--- | :--- | :--- |
| **Knowledge Graph Memory** | `memory` | `@modelcontextprotocol/server-memory` | [MCP Servers](https://github.com/modelcontextprotocol/servers) |
| **Sequential Thinking** | `sequential-thinking` | `@modelcontextprotocol/server-sequential-thinking` | [MCP Servers](https://github.com/modelcontextprotocol/servers) |
| **Web Fetch** | `fetch` | `mcp-fetch-server` | [npm: mcp-fetch-server](https://www.npmjs.com/package/mcp-fetch-server) |
| **Playwright Browser** | `playwright` | `@playwright/mcp@latest` | [Microsoft Playwright MCP](https://github.com/microsoft/playwright-mcp) |
| **Local Filesystem** | `filesystem` | `@modelcontextprotocol/server-filesystem` *(arg: folder path, default `.`)* | [MCP Servers](https://github.com/modelcontextprotocol/servers) |
| **YouTube Transcript** | `youtube-transcript` | `@sinco-lab/mcp-youtube-transcript` | [npm: @sinco-lab/mcp-youtube-transcript](https://www.npmjs.com/package/@sinco-lab/mcp-youtube-transcript) |
| **Context7 Docs** | `context7` | `@upstash/context7-mcp` | [Upstash Context7](https://github.com/upstash/context7) |

### Developer, Productivity & Messaging Connectors

| Connector | Server Name | Transport / Package or URL | Required Credential / Config | Official Token / Setup Portal |
| :--- | :--- | :--- | :--- | :--- |
| **GitHub** | `github` | `@modelcontextprotocol/server-github` | `GITHUB_PERSONAL_ACCESS_TOKEN` (`ghp_...`) | [GitHub PAT Settings](https://github.com/settings/tokens) |
| **PostgreSQL** | `postgres` | `@modelcontextprotocol/server-postgres` | Connection URI (`postgresql://user:pass@host:5432/db`) | [PostgreSQL Docs](https://www.postgresql.org/docs/) |
| **Docker Engine** | `docker` | `@swartdraak/docker-mcp-server` | Local Docker daemon running | [Docker Desktop](https://www.docker.com/products/docker-desktop/) |
| **Supabase** | `supabase` | `@supabase/mcp-server-supabase@latest` | `--access-token` (`sbp_...`) | [Supabase Access Tokens](https://supabase.com/dashboard/account/tokens) |
| **Brave Web Search** | `brave-search` | `@modelcontextprotocol/server-brave-search` | `BRAVE_API_KEY` (`BSA...`) | [Brave Search API](https://brave.com/search/api/) |
| **Google Maps** | `google-maps` | `@modelcontextprotocol/server-google-maps` | `GOOGLE_MAPS_API_KEY` (`AIza...`) | [Google Maps Platform](https://console.cloud.google.com/google/maps-apis/) |
| **Notion** | `notion` | `@notionhq/notion-mcp-server` | `NOTION_TOKEN` (`ntn_...` or `secret_...`) | [Notion Integrations](https://www.notion.so/profile/integrations) |
| **Linear** | `linear` | **Remote HTTP**: `https://mcp.linear.app/mcp` | `Authorization: Bearer lin_api_...` | [Linear Security & API](https://linear.app/settings/api) |
| **Stripe** | `stripe` | `@stripe/mcp --tools=all` | `STRIPE_SECRET_KEY` (`sk_test_...` / `sk_live_...`) | [Stripe API Keys](https://dashboard.stripe.com/apikeys) |
| **Slack Workspace (MCP)** | `slack-mcp` | `@modelcontextprotocol/server-slack` | `SLACK_BOT_TOKEN` (`xoxb-...`) + `SLACK_TEAM_ID` (`T...`) | [Slack API Apps](https://api.slack.com/apps) |
| **Google Drive** | `google-drive` | `@piotr-agier/google-drive-mcp` | `GOOGLE_DRIVE_OAUTH_CREDENTIALS` (`/path/to/gcp-oauth.keys.json`) | [Google Cloud Credentials](https://console.cloud.google.com/apis/credentials) |
| **Discord Bot** | `discord` | `@pasympa/discord-mcp` | `DISCORD_TOKEN` | [Discord Developer Portal](https://discord.com/developers/applications) |
| **Atlassian Jira** | `jira` | `@automate-io/jira-mcp-server` | `JIRA_URL`, `JIRA_USERNAME`, `JIRA_TOKEN` | [Atlassian API Tokens](https://id.atlassian.com/manage-profile/security/api-tokens) |
| **Native Channels** | `whatsapp-native`, `email-native`, `teams-native` | Native integration | Configured in **Connections → Messaging & Mail** | [Channel Integrations Guide](/integrations-messaging-email) |

---

## Custom MCP (`mcpServers` JSON)

Open **Connections → Custom MCP** to add any standard IDE `mcp_config.json` definition (`POST /api/connections/mcp/sync`):

```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_..."
      }
    },
    "linear": {
      "url": "https://mcp.linear.app/mcp",
      "headers": {
        "Authorization": "Bearer lin_api_..."
      }
    }
  }
}
```

Use **Added** in **Connections** to enable/disable global MCP connections, inspect discovered tools, or re-test endpoints.

---

## Per-Agent Tool Allowlists (Save Tokens)

Full MCP servers often ship 20–40 tool definitions, costing thousands of input tokens on every LLM turn. Kinatik solves this in two ways:

1. **Automatic Schema & Description Compaction** (`compactToolDescription()`, `compactJsonSchema()`): Strips verbose schema metadata and truncates overlong descriptions before sending tools to the model.
2. **Per-Node Tool Allowlists (`enabledTools`)**:
   - Select any MCP block in Studio and open **Inspector → Tools**.
   - Click **Test MCP** (`POST /api/connections/mcp/:id/test` or per-node test) to discover live tools.
   - Filter by tool name or click **Check All / Uncheck All**, then check **only** the tools needed by the Agent connected to that block.
   - Duplicated MCP blocks (e.g., `GitHub` #1 wired to `Code Agent` vs `GitHub` #2 wired to `Researcher Agent`) retain isolated per-block `enabledTools` arrays.

![MCP Tools Allowlist in Inspector](/screenshots/04-inspector-mcp-tools.png)

---

## Native WhatsApp Connector (`lib_mcp_whatsapp`)

In addition to single-number triggers, **WhatsApp Connector** (`transport: 'whatsapp'`) is available in Studio for AI-driven bulk/template messaging:

- Exposes `whatsapp_list_recipients`, `whatsapp_send_message`, and `whatsapp_send_template_bulk` (supports `{{name}}` interpolation per recipient).
- Configure recipients (`Name` + `Phone`) and optional template hints in **Inspector → Config**, test via **Verify WhatsApp Connector**, and filter its 3 tools under **Inspector → Tools**.
