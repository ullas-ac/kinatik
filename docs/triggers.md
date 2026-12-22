# Triggers & Channel Delivery

Publish any workflow in Studio to activate background triggers. Both **Input Trigger** and **Output Trigger** inspect live connection states under **Connections** so unavailable channels are flagged clearly.

## Chat Channels (With `YES` Confirmation)

WhatsApp, Slack, and Microsoft Teams use a 5-minute `pending_confirmations` handshake to prevent accidental automated runs: when an inbound message matches your trigger rules, Kinatik replies asking for **`YES`** confirmation (reply `yes` to launch with the original message, or `no` to cancel).

### WhatsApp
- **Linked Device (QR)**: Pair your existing WhatsApp account via QR in **Connections → Messaging & Mail**. Your paired default number handles both inbound self/direct instructions (without self-reply loops) and outbound replies/attachments.
- **Meta Cloud API**: Configure Phone Number ID, Verify Token, and Access Token for webhook triggers (`/api/hooks/whatsapp/:slug`).

### Slack (Socket Mode)
- Configure App-Level Token (`xapp-...`), Bot User OAuth Token (`xoxb-...`), and default Channel ID (`C...`, after running `/invite @YourBot`).
- Supports `any`, `contains`, `exact`, `starts_with`, and `regex` matching, automatically strips `@Bot` mentions, handles `rich_text` blocks, and deduplicates `message` / `app_mention` events.

### Microsoft Teams
- Supports legacy Incoming Webhooks and **Power Automate Workflows** URLs (`powerplatform.com` / `logic.azure.com`), automatically wrapping outbound messages in Adaptive Card envelopes.

## Email Triggers (IMAP / SMTP — Immediate Execution)

- **Simplified Provider Setup**: Choose **Gmail** (Google OAuth 2.0 or 16-character Google App Password), **Outlook / Hotmail / M365** (Microsoft OAuth 2.0 PKCE or Device Code login with silent token refresh, since Basic Auth is disabled with `535 5.7.139`), **iCloud**, **Yahoo**, or **Custom**.
- **Rule Engine**: Filter incoming IMAP `INBOX` mail with dedicated **From**, **Subject**, and **Additional Body/Header** filters (`contains`, `not_contains`, `equals`, `starts_with`, `ends_with`, `regex`, `Match ALL` / `Match ANY`), validate syntax with **Save & Validate Rules**, and test live against sample emails before publishing. Matched emails trigger immediately without confirmation prompts.

## Schedules & Local API Hooks

- **Schedule (`croner`)**: Run flows on recurring cron schedules or one-time timestamps.
- **Local API Hook (`POST /api/hooks/:slug`)**: Trigger workflows from scripts or external services, optionally gated by a workspace API key (`Authorization: Bearer kf_live_...` or `x-api-key`).
