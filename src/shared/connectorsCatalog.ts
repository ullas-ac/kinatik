import { McpBlockConfig } from './types.js';

export type MarketplaceCategory = 'instant' | 'developer' | 'productivity' | 'messaging';

export interface ConnectorFieldSpec {
  key: string;
  label: string;
  placeholder: string;
  target: 'env' | 'arg' | 'header_bearer';
  /** Optional CLI flag prepended before `val` when target === 'arg' (e.g. '--access-token'). */
  flagName?: string;
  secret?: boolean;
  defaultValue?: string;
}

export interface MarketplaceConnectorSpec {
  id: string;
  /** Default server key stored in mcp_connections / mcp_config.json. */
  serverName: string;
  name: string;
  description: string;
  category: MarketplaceCategory;
  badgeText: string;
  transport: 'stdio' | 'http' | 'native';
  /** Base MCP config before substituting any user field values. */
  baseCommand?: string;
  baseArgs?: string[];
  baseUrl?: string;
  fields: ConnectorFieldSpec[];
  nativeAppKind?: 'whatsapp' | 'slack' | 'teams' | 'email';
}

/**
 * Curated directory of verified, real-world MCP connectors and native Kinatik channels.
 * Instant connectors require zero credentials and start locally via npx in one click.
 */
export const CONNECTOR_MARKETPLACE: MarketplaceConnectorSpec[] = [
  {
    id: 'mkt_memory',
    serverName: 'memory',
    name: 'Knowledge Graph Memory',
    description: 'Persistent local knowledge graph so agents remember entities and facts across runs.',
    category: 'instant',
    badgeText: '1-Click · No Key',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-memory'],
    fields: [],
  },
  {
    id: 'mkt_thinking',
    serverName: 'sequential-thinking',
    name: 'Sequential Thinking',
    description: 'Structured step-by-step reasoning and hypothesis refinement for complex agents.',
    category: 'instant',
    badgeText: '1-Click · No Key',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
    fields: [],
  },
  {
    id: 'mkt_fetch',
    serverName: 'fetch',
    name: 'Web Fetch',
    description: 'Fetch live web pages, APIs, and convert HTML content into clean Markdown.',
    category: 'instant',
    badgeText: '1-Click · No Key',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', 'mcp-fetch-server'],
    fields: [],
  },
  {
    id: 'mkt_playwright',
    serverName: 'playwright',
    name: 'Playwright Browser',
    description: 'Automate headless Chromium pages, take snapshots, and interact with dynamic web apps.',
    category: 'instant',
    badgeText: '1-Click · No Key',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@playwright/mcp@latest'],
    fields: [],
  },
  {
    id: 'mkt_filesystem',
    serverName: 'filesystem',
    name: 'Local Filesystem',
    description: 'Read, search, and edit files in an authorized local workspace folder.',
    category: 'instant',
    badgeText: 'Local Folder',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-filesystem'],
    fields: [
      {
        key: 'folderPath',
        label: 'Allowed Folder Path',
        placeholder: '/Users/you/Documents',
        target: 'arg',
        defaultValue: '.',
      },
    ],
  },
  {
    id: 'mkt_github',
    serverName: 'github',
    name: 'GitHub',
    description: 'Search repositories, read code, inspect pull requests, and manage issues.',
    category: 'developer',
    badgeText: 'API Token',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-github'],
    fields: [
      {
        key: 'GITHUB_PERSONAL_ACCESS_TOKEN',
        label: 'Personal Access Token',
        placeholder: 'ghp_...',
        target: 'env',
        secret: true,
      },
    ],
  },
  {
    id: 'mkt_postgres',
    serverName: 'postgres',
    name: 'PostgreSQL',
    description: 'Inspect database schemas and execute read-only SQL queries directly from flows.',
    category: 'developer',
    badgeText: 'Connection URI',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-postgres'],
    fields: [
      {
        key: 'connectionUri',
        label: 'PostgreSQL URI',
        placeholder: 'postgresql://user:pass@localhost:5432/mydb',
        target: 'arg',
        secret: true,
      },
    ],
  },
  {
    id: 'mkt_brave',
    serverName: 'brave-search',
    name: 'Brave Web Search',
    description: 'Real-time web and local business search backed by Brave Search API.',
    category: 'developer',
    badgeText: 'API Key',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-brave-search'],
    fields: [
      {
        key: 'BRAVE_API_KEY',
        label: 'Brave Search API Key',
        placeholder: 'BSA...',
        target: 'env',
        secret: true,
      },
    ],
  },
  {
    id: 'mkt_maps',
    serverName: 'google-maps',
    name: 'Google Maps',
    description: 'Geocoding, place search, distances, and elevation via Google Maps Platform.',
    category: 'developer',
    badgeText: 'API Key',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-google-maps'],
    fields: [
      {
        key: 'GOOGLE_MAPS_API_KEY',
        label: 'Google Maps API Key',
        placeholder: 'AIza...',
        target: 'env',
        secret: true,
      },
    ],
  },
  {
    id: 'mkt_notion',
    serverName: 'notion',
    name: 'Notion',
    description: 'Search pages, update databases, and retrieve Notion workspace knowledge.',
    category: 'productivity',
    badgeText: 'Internal Token',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@notionhq/notion-mcp-server'],
    fields: [
      {
        key: 'NOTION_TOKEN',
        label: 'Notion Integration Secret',
        placeholder: 'ntn_... or secret_...',
        target: 'env',
        secret: true,
      },
    ],
  },
  {
    id: 'mkt_linear',
    serverName: 'linear',
    name: 'Linear',
    description: 'Remote Streamable HTTP MCP for searching issues, updating cycles, and triage.',
    category: 'productivity',
    badgeText: 'Remote HTTP',
    transport: 'http',
    baseUrl: 'https://mcp.linear.app/mcp',
    fields: [
      {
        key: 'LINEAR_API_KEY',
        label: 'Linear Personal API Key',
        placeholder: 'lin_api_...',
        target: 'header_bearer',
        secret: true,
      },
    ],
  },
  {
    id: 'mkt_stripe',
    serverName: 'stripe',
    name: 'Stripe',
    description: 'Look up customers, invoices, refunds, and payment links in Stripe.',
    category: 'productivity',
    badgeText: 'Secret Key',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@stripe/mcp', '--tools=all'],
    fields: [
      {
        key: 'STRIPE_SECRET_KEY',
        label: 'Stripe Secret Key',
        placeholder: 'sk_test_... or sk_live_...',
        target: 'env',
        secret: true,
      },
    ],
  },
  {
    id: 'mkt_slack_mcp',
    serverName: 'slack-mcp',
    name: 'Slack Workspace (MCP)',
    description: 'Read channel history, post messages, and reply to threads via Slack Bot MCP.',
    category: 'productivity',
    badgeText: 'Bot Token',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-slack'],
    fields: [
      {
        key: 'SLACK_BOT_TOKEN',
        label: 'Bot User OAuth Token',
        placeholder: 'xoxb-...',
        target: 'env',
        secret: true,
      },
      {
        key: 'SLACK_TEAM_ID',
        label: 'Slack Team ID',
        placeholder: 'T01234567',
        target: 'env',
      },
    ],
  },
  {
    id: 'mkt_whatsapp_native',
    serverName: 'whatsapp-native',
    name: 'WhatsApp (QR / Cloud API)',
    description: 'Linked-device QR pairing with message triggers & mandatory YES confirmation.',
    category: 'messaging',
    badgeText: 'Native Channel',
    transport: 'native',
    nativeAppKind: 'whatsapp',
    fields: [],
  },
  {
    id: 'mkt_email_native',
    serverName: 'email-native',
    name: 'Email (IMAP & SMTP)',
    description: 'Flexible IMAP rule triggers (no confirmation) and outbound SMTP notifications.',
    category: 'messaging',
    badgeText: 'Native Channel',
    transport: 'native',
    nativeAppKind: 'email',
    fields: [],
  },
  {
    id: 'mkt_teams_native',
    serverName: 'teams-native',
    name: 'Microsoft Teams',
    description: 'Teams webhook triggers with mandatory YES confirmation and channel replies.',
    category: 'messaging',
    badgeText: 'Native Channel',
    transport: 'native',
    nativeAppKind: 'teams',
    fields: [],
  },
  {
    id: 'mkt_youtube',
    serverName: 'youtube-transcript',
    name: 'YouTube Transcript',
    description: 'Fetch captions, subtitles, and full transcripts from YouTube videos for summarization.',
    category: 'instant',
    badgeText: '1-Click · No Key',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@sinco-lab/mcp-youtube-transcript'],
    fields: [],
  },
  {
    id: 'mkt_context7',
    serverName: 'context7',
    name: 'Context7 Docs',
    description: 'Pull live up-to-date framework and library documentation directly into agent context.',
    category: 'instant',
    badgeText: '1-Click · No Key',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@upstash/context7-mcp'],
    fields: [],
  },
  {
    id: 'mkt_docker',
    serverName: 'docker',
    name: 'Docker Engine',
    description: 'Inspect containers, images, logs, and compose stacks via your local Docker daemon.',
    category: 'developer',
    badgeText: '1-Click · Local Daemon',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@swartdraak/docker-mcp-server'],
    fields: [],
  },
  {
    id: 'mkt_gdrive',
    serverName: 'google-drive',
    name: 'Google Drive',
    description: 'Search, read, and organize Docs, Sheets, and Drive files via Google OAuth keys.',
    category: 'productivity',
    badgeText: 'OAuth Keys Path',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@piotr-agier/google-drive-mcp'],
    fields: [
      {
        key: 'GOOGLE_DRIVE_OAUTH_CREDENTIALS',
        label: 'OAuth Keys JSON Path',
        placeholder: '/Users/you/.kinatik/gcp-oauth.keys.json',
        target: 'env',
      },
    ],
  },
  {
    id: 'mkt_discord',
    serverName: 'discord',
    name: 'Discord Bot',
    description: 'Read channels, post messages, and automate Discord server threads via Bot Token.',
    category: 'messaging',
    badgeText: 'Bot Token',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@pasympa/discord-mcp'],
    fields: [
      {
        key: 'DISCORD_TOKEN',
        label: 'Discord Bot Token',
        placeholder: 'MT...',
        target: 'env',
        secret: true,
      },
    ],
  },
  {
    id: 'mkt_jira',
    serverName: 'jira',
    name: 'Atlassian Jira',
    description: 'Search JQL issues, create tickets, and transition Jira sprints via API token.',
    category: 'productivity',
    badgeText: 'API Token',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@automate-io/jira-mcp-server'],
    fields: [
      {
        key: 'JIRA_URL',
        label: 'Jira Site URL',
        placeholder: 'https://your-org.atlassian.net',
        target: 'env',
      },
      {
        key: 'JIRA_USERNAME',
        label: 'Atlassian Email',
        placeholder: 'you@company.com',
        target: 'env',
      },
      {
        key: 'JIRA_TOKEN',
        label: 'Jira API Token',
        placeholder: 'ATATT3x...',
        target: 'env',
        secret: true,
      },
    ],
  },
  {
    id: 'mkt_supabase',
    serverName: 'supabase',
    name: 'Supabase',
    description: 'Query Postgres tables, edge functions, and Supabase projects with a personal token.',
    category: 'developer',
    badgeText: 'Access Token',
    transport: 'stdio',
    baseCommand: 'npx',
    baseArgs: ['-y', '@supabase/mcp-server-supabase@latest'],
    fields: [
      {
        key: 'SUPABASE_ACCESS_TOKEN',
        label: 'Supabase Personal Access Token',
        placeholder: 'sbp_...',
        target: 'arg',
        flagName: '--access-token',
        secret: true,
      },
    ],
  },
];

/**
 * Build a concrete `McpBlockConfig` from a Marketplace connector template and user field values.
 */
export function buildMcpConfigFromMarketplace(
  spec: MarketplaceConnectorSpec,
  fieldValues: Record<string, string>
): McpBlockConfig {
  if (spec.transport === 'http') {
    const headers: Record<string, string> = {};
    for (const f of spec.fields) {
      const val = (fieldValues[f.key] ?? f.defaultValue ?? '').trim();
      if (f.target === 'header_bearer' && val) {
        headers.Authorization = `Bearer ${val}`;
      }
    }
    return {
      transport: 'http',
      url: spec.baseUrl || '',
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    };
  }

  const args = [...(spec.baseArgs ?? [])];
  const env: Record<string, string> = {};
  for (const f of spec.fields) {
    const val = (fieldValues[f.key] ?? f.defaultValue ?? '').trim();
    if (!val) continue;
    if (f.target === 'arg') {
      if (f.flagName) {
        args.push(f.flagName, val);
      } else {
        args.push(val);
      }
    } else if (f.target === 'env') {
      env[f.key] = val;
    }
  }

  return {
    transport: 'stdio',
    command: spec.baseCommand || 'npx',
    args,
    ...(Object.keys(env).length > 0 ? { env } : {}),
  };
}
