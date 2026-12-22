import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Kinatik',
  description: 'Local-first, minimal agentic workflow studio and execution CLI',
  base: process.env.DOCS_BASE || '/kinatik/',
  cleanUrls: true,
  head: [
    ['link', { rel: 'icon', href: '/kinatik/favicon.ico' }],
    ['link', { rel: 'apple-touch-icon', href: '/kinatik/kinatik-logo-180.png' }],
    ['meta', { name: 'theme-color', content: '#5E5CE6' }],
  ],
  themeConfig: {
    logo: '/kinatik-logo-64.png',
    siteTitle: 'Kinatik',
    search: {
      provider: 'local',
    },
    nav: [
      { text: 'Quick Start', link: '/getting-started' },
      { text: 'AI Providers', link: '/ai-providers' },
      { text: 'MCP & Tools', link: '/mcp-and-tools' },
      { text: 'Integrations', link: '/integrations-messaging-email' },
      { text: 'Security', link: '/accounts-and-security' },
      { text: 'npm (v0.1.5)', link: 'https://www.npmjs.com/package/kinatik' },
    ],
    sidebar: [
      {
        text: 'Getting Started',
        items: [
          { text: 'Overview', link: '/' },
          { text: 'Installation, CLI & Workspace', link: '/getting-started' },
          { text: 'AI Model Providers', link: '/ai-providers' },
        ],
      },
      {
        text: 'Workflow Studio',
        items: [
          { text: 'Canvas, Nodes & 8-Port System', link: '/studio-and-agents' },
          { text: 'Agent Feedback Loops', link: '/feedback-loops' },
          { text: 'MCP Connectors & Built-in Tools', link: '/mcp-and-tools' },
          { text: 'Attachments & Markdown Skills', link: '/attachments-and-skills' },
        ],
      },
      {
        text: 'Triggers & Integrations',
        items: [
          { text: 'Slack, Teams, WhatsApp, Email & Cron', link: '/integrations-messaging-email' },
        ],
      },
      {
        text: 'Operations & Governance',
        items: [
          { text: 'Accounts, Passwords, Roles & Keys', link: '/accounts-and-security' },
          { text: 'Per-Flow Token Analytics', link: '/analytics' },
        ],
      },
      {
        text: 'Engineering Reference',
        items: [
          { text: 'Architecture, Schema & HTTP API', link: '/changes/kinatik-mvp' },
        ],
      },
    ],
    socialLinks: [
      { icon: 'github', link: 'https://github.com/ullas-ac/kinatik' },
    ],
    footer: {
      message: 'Released under the Functional Source License (FSL-1.1-ALv2).',
      copyright: 'Copyright © 2026 Kinatik',
    },
  },
});
