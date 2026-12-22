# Slack, Teams, WhatsApp, Email & Cron Setup

Configure messaging and mail credentials once in **Connections → Messaging & Mail**, then attach **Input Trigger** and **Output Trigger** blocks inside any workflow. Both trigger blocks disable external channel pills when a connection is turned off or unconfigured so broken workflows cannot go unnoticed.

![Connections Messaging & Mail](/screenshots/07-connections-apps.png)

---

## Confirmation Model Summary

| Channel | Inbound Confirmation | Trigger Execution |
| :--- | :--- | :--- |
| **WhatsApp** | Mandatory `YES` / `NO` reply (5-minute TTL) | Prevents accidental runs from casual messages |
| **Slack** | Mandatory `YES` / `NO` reply (5-minute TTL) | Replies in thread with confirmation & final result |
| **Microsoft Teams** | Mandatory `YES` / `NO` reply (5-minute TTL) | Triggers via incoming webhook hook |
| **Email (IMAP / Hook)** | **No confirmation** | Executes immediately when matching your rule filter |
| **Schedule / Local API** | **No confirmation** | Runs directly on cron schedule or HTTP POST |

---

## Slack (Socket Mode + Webhook Fallback)

Kinatik connects directly from localhost using Slack **Socket Mode** (local outbound WebSocket — **no ngrok or public URL required**).

### Official Setup Portal
- Create and configure your app at **[Slack API Apps](https://api.slack.com/apps)** (`api.slack.com/apps`) · Official docs: [Slack Socket Mode](https://api.slack.com/apis/connections/socket).

### Exact 4-Step Configuration Checklist
1. **Socket Mode & App-Level Token (`xapp-...`)**:
   - In your Slack App → **Socket Mode** → toggle **Enable Socket Mode** on.
   - Generate an **App-Level Token** with scope `connections:write`.
   - Copy the token starting with **`xapp-...`** (do **not** paste App ID `A...`).
2. **Event Subscriptions**:
   - Go to **Event Subscriptions** → enable **Events**.
   - Under **Subscribe to bot events**, add:
     - `message.channels` (public channels)
     - `app_mention` (`@YourBot ...` mentions)
     - Optional: `message.groups` (private channels) and `message.im` (direct messages)
   - Click **Save Changes**.
3. **OAuth & Bot Scopes (`xoxb-...`)**:
   - Go to **OAuth & Permissions → Scopes → Bot Token Scopes** and add:
     - `channels:history`
     - `chat:write`
     - `app_mentions:read`
     - *(Plus `groups:history` / `im:history` if using private channels or DMs.)*
   - Click **Install to Workspace** (or **Reinstall to Workspace**) and copy the **Bot User OAuth Token** starting with **`xoxb-...`** (do **not** paste Bot ID).
4. **Channel ID & `/invite`**:
   - Copy your Slack Channel ID (e.g., `C01234567`, visible at the bottom of **Channel Details** in Slack).
   - Open that Slack channel and run:
     ```text
     /invite @YourBotName
     ```
   - In Kinatik **Connections → Messaging & Mail → Slack**, enable the toggle, paste `xapp-...`, `xoxb-...`, Channel ID (and optional Incoming Webhook URL fallback), then click **Test & Connect**.

::: tip Built-in Diagnostics
`POST /api/connections/apps/slack/test` independently validates `apps.connections.open` (`xapp-`), `auth.test` + `chat:write` (`xoxb-`), and channel membership (`conversations.history` / `conversations.join`), alerting immediately on `not_in_channel` or pasted IDs instead of tokens. Kinatik also strips leading `@Bot` mentions and deduplicates `message` + `app_mention` events automatically.
:::

---

## Microsoft Teams

### Option A: Power Automate Workflows Webhook (Modern Teams Standard)
Microsoft replaced legacy Office 365 Connectors with **Workflows** (Power Automate). Kinatik automatically detects `powerplatform.com` / `logic.azure.com` URLs and wraps outbound messages in valid Teams **Adaptive Card** envelopes (`buildTeamsWebhookPayload()`).

1. Open **[Microsoft Power Automate](https://make.powerautomate.com/)** or click **`...` → Workflows** inside a Teams channel.
   - Official docs: [Post a workflow when a webhook request is received](https://support.microsoft.com/en-us/office/create-incoming-webhooks-with-workflows-for-microsoft-teams-8ae491c7-5237-4dc8-ba3a-6d51e2401453).
2. Choose the template **"Post to a channel when a webhook request is received"** (or **"Post to a chat when a webhook request is received"** for a private/self chat if company policy restricts channel creation).
3. Copy the generated HTTP POST URL and paste it into **Connections → Messaging & Mail → Microsoft Teams → Webhook URL**.
4. Click **Test & Connect** to verify a test Adaptive Card delivers into Teams.

### Option B: Inbound Teams Hook (`POST /api/hooks/teams/:slug`)
- Configure an **Input Trigger** (`Teams`, slug `e.g. ops-alerts`) and point an Outgoing Webhook / Power Automate HTTP action to:
  ```text
  POST http://<your-host>:4180/api/hooks/teams/ops-alerts
  ```
- Incoming `<at>Bot</at>` mention tags are stripped automatically, and Kinatik replies requesting `YES` confirmation before execution.

---

## WhatsApp

### Option A: WhatsApp Web Linked Device (QR — Recommended)
1. In **Connections → Messaging & Mail → WhatsApp**, keep **WhatsApp Web Linked Device (QR - Free)** selected.
2. Click **Pair WhatsApp (QR)**.
3. On your phone, open **WhatsApp → Settings → Linked Devices → Link a Device** and scan the QR code.
4. Once connected, your **default paired WhatsApp number** serves both for receiving instructions (including **Message Yourself** via Baileys `lidUser` matching and loop prevention) and sending text + file/image output replies (`sendAsset`).

### Option B: Meta WhatsApp Cloud API
- Create an app at **[Meta for Developers](https://developers.facebook.com/apps/)** → **WhatsApp → API Setup** · Docs: [WhatsApp Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api).
- Switch the WhatsApp dropdown in Connections to **Meta Cloud API**, enter **Phone Number ID**, **Permanent Access Token**, and **Default Recipient**, and point Meta's Webhook callback to:
  - Verification (`GET`): `http://<host>:4180/api/hooks/whatsapp/<slug>`
  - Events (`POST`): `http://<host>:4180/api/hooks/whatsapp/<slug>`

---

## Email (IMAP Polling, SMTP Sending & Rule Engine)

Kinatik includes one-click presets for **Gmail**, **Outlook / Hotmail / Microsoft 365**, **iCloud**, **Yahoo**, and **Custom** SMTP/IMAP servers.

| Provider | SMTP Host / Port | IMAP Host / Port | Authentication Method |
| :--- | :--- | :--- | :--- |
| **Gmail** | `smtp.gmail.com:587` | `imap.gmail.com:993` (SSL) | Google OAuth 2.0 **or** 16-char Google App Password |
| **Outlook / M365** | `smtp-mail.outlook.com:587` (consumer) / `smtp.office365.com:587` (org) | `outlook.office365.com:993` (SSL) | Microsoft OAuth 2.0 (`XOAUTH2` PKCE or Device Code) |
| **iCloud Mail** | `smtp.mail.me.com:587` | `imap.mail.me.com:993` (SSL) | Apple ID + App-Specific Password |
| **Yahoo Mail** | `smtp.mail.yahoo.com:465` (SSL) | `imap.mail.yahoo.com:993` (SSL) | Yahoo App Password |

### Setting Up Gmail
Google blocks regular account passwords for SMTP/IMAP (`535 5.7.8 BadCredentials`). Choose either:
- **16-Character App Password**: Enable 2-Step Verification and generate an App Password at **[myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)**. Paste your Gmail address + 16-char password.
- **Sign in with Google (OAuth 2.0)**: Create an OAuth Client ID at **[Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials)** with Authorized Redirect URI:
  ```text
  http://127.0.0.1:4180/api/oauth/email/google/callback
  ```
  *(Or set `KINATIK_GOOGLE_OAUTH_CLIENT_ID` / `KINATIK_GOOGLE_OAUTH_CLIENT_SECRET` in env.)*

### Setting Up Outlook / Hotmail / Microsoft 365
Microsoft permanently disabled Basic Auth / App Passwords (`535 5.7.139 Authentication unsuccessful`). Kinatik uses **Microsoft OAuth 2.0** (`XOAUTH2` with automatic `refresh_token` renewal):
1. Open **[Microsoft Azure Portal → App Registrations](https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade)** and click **New registration**.
2. Select **Accounts in any organizational directory and personal Microsoft accounts**.
3. Under **Authentication**, add Web/Mobile redirect URI:
   ```text
   http://127.0.0.1:4180/api/oauth/email/microsoft/callback
   ```
   and enable **Allow public client flows** if using **Device Code** login.
4. Paste the **Application (client) ID** under **Microsoft OAuth App Client ID** in Connections (or set `KINATIK_MICROSOFT_OAUTH_CLIENT_ID`) and click **Sign in with Microsoft** or **Device Code**.

### Setting Up iCloud or Yahoo
- **iCloud**: Generate an app-specific password at **[appleid.apple.com](https://appleid.apple.com/)**.
- **Yahoo**: Generate an app password under **[Yahoo Account Security](https://login.yahoo.com/account/security)**.

### Inbound Email Rule Builder (Inspector)

![Inbound Email Trigger Rules in Inspector](/screenshots/11-email-trigger-rules.png)

Select your **Email Input Trigger** in Studio to configure incoming `INBOX` filters (`pollImapOnce()` baselines `uidNext - 1` on initial connect so historical unread mail does not fire old workflows):
- Dedicated optional **From (Sender)** and **Subject** fields.
- **Additional Filters (Body / Extra)** (`+ Add Body Filter`) supporting `body` or `any` fields.
- Operators: `contains`, `not_contains`, `equals`, `starts_with`, `ends_with`, `regex` (plus case-sensitivity toggle `Aa` and `Match ALL (AND)` / `Match ANY (OR)`).
- Click **Save & Validate Rules** (`validateTriggerRules()`) and test immediately against sample email headers/bodies using **Test Rules with a Sample Email** (`evaluateEmailRules()`).

---

## Schedules (`croner`) & Local HTTP API Hooks

- **Schedule Trigger**: Choose **Cron** (e.g., `*/15 * * * *`) or **Run At** ISO timestamp and toggle **Enable background schedule**, then **Publish** the flow.
- **Local API Hook (`POST /api/hooks/:slug`)**:
  ```bash
  curl -X POST http://127.0.0.1:4180/api/hooks/my-flow-slug \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer kf_live_YOUR_API_KEY" \
    -d '{"task":"Generate release notes"}'
  ```
