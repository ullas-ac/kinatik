---
layout: home

hero:
  name: "Kinatik"
  text: "Local-First Agentic Workflow Studio"
  tagline: "Visual multi-agent orchestration, scoped MCP toolchains, conditional feedback loops, native WhatsApp/Slack/Teams/Email triggers, and per-run token telemetry running 100% locally via SQLite."
  image:
    src: /kinatik-logo-192.png
    alt: Kinatik logo
  actions:
    - theme: brand
      text: Installation & CLI
      link: /getting-started
    - theme: alt
      text: AI Providers Setup
      link: /ai-providers
    - theme: alt
      text: Channel Integrations
      link: /integrations-messaging-email

features:
  - icon: 🎯
    title: Visual 8-Port Studio Canvas
    details: Build flows with 13 specialized prebuilt Agents, Input/Output Triggers, Prompts, Rules, Skills, Attachments, and MCP blocks with direction normalization and live step spinners.
  - icon: 🔁
    title: Conditional Agent Feedback Loops
    details: Route verifier Agents back to upstream builder Agents via [FEEDBACK_NEEDED] with configurable 1x–10x loop limits and per-Agent maxTurns caps.
  - icon: 🧰
    title: Scoped MCP Allowlists & Native Tools
    details: Install 23 Marketplace connectors or custom stdio/HTTP mcpServers JSON, discover tools live, and restrict exposed tools per Agent to cut token bloat.
  - icon: 💬
    title: Production Slack, Teams, WhatsApp & Email
    details: Full setup for Slack Socket Mode, Teams Adaptive Cards, WhatsApp Linked Device QR / Cloud API, and OAuth 2.0 / App Password IMAP+SMTP rule engines.
  - icon: 🔐
    title: Accounts, Invites & RBAC
    details: Self-signup accounts start as Admin, teammates log in with Admin-issued email/password credentials, passwords reset inline, and Admin/Editor/Readonly roles protect every route.
  - icon: 📊
    title: Per-Run Token Telemetry
    details: Track Input, Output, Cached, Reasoning tokens, LLM turn counts, and exact invoked tool names per run without leaving localhost.
---

## Studio at a Glance

![Kinatik Workflow Studio with Feedback Loop](/screenshots/03-studio-feedback-loop.png)
