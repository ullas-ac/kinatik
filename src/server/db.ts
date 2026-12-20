import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AppIntegrationKind,
  AppIntegrationRecord,
  ExecutionRun,
  FlowAnalytics,
  FlowAsset,
  FlowDailyPoint,
  FlowEdge,
  FlowListItem,
  FlowModelCostMetric,
  FlowNode,
  FlowNodePerfMetric,
  FlowRecord,
  FlowStatus,
  isValidEdgePair,
  LibraryItem,
  MAX_NODE_PORTS,
  McpBlockConfig,
  McpConnectionRecord,
  normalizeFlowEdges,
  PendingConfirmation,
  ProviderConfig,
  ProviderKind,
  TriggerType,
  validateFeedbackConnection,
  WorkspaceApiKey,
  WorkspaceRole,
  WorkspaceUser,
} from '../shared/types.js';
import { rollupRunTelemetry } from '../shared/pricing.js';

/**
 * Resolve the local Kinatik data directory (~/.kinatic), auto-migrating any legacy ~/.kinatic
 * or ~/.kuroflow workspace on first boot so saved workflows, credentials, and assets are preserved.
 */
export function getKinatikHome(): string {
  const configuredHome = process.env.KINATIK_HOME || process.env.KUROFLOW_HOME;
  if (configuredHome) {
    return configuredHome;
  }

  const kinatikDir = path.join(os.homedir(), '.kinatik');
  if (!fs.existsSync(kinatikDir)) {
    const legacyCandidates = [
      path.join(os.homedir(), '.kinatic'),
      path.join(os.homedir(), '.kuroflow'),
    ];
    const legacyDir = legacyCandidates.find((dir) => fs.existsSync(dir));
    if (legacyDir) {
      try {
        fs.mkdirSync(kinatikDir, { recursive: true });
        for (const entry of fs.readdirSync(legacyDir)) {
          const srcPath = path.join(legacyDir, entry);
          const destName = entry.startsWith('kuroflow.db')
            ? entry.replace('kuroflow.db', 'kinatik.db')
            : entry.startsWith('kinatic.db')
              ? entry.replace('kinatic.db', 'kinatik.db')
              : entry;
          const destPath = path.join(kinatikDir, destName);
          fs.cpSync(srcPath, destPath, { recursive: true, errorOnExist: false });
        }
      } catch {
        return legacyDir;
      }
    }
  }
  return kinatikDir;
}

/** Resolve the SQLite database path, honoring KINATIK_DB_PATH / KUROFLOW_DB_PATH for tests or custom installs. */
export function getDefaultDbPath(): string {
  const envDbPath = process.env.KINATIK_DB_PATH || process.env.KUROFLOW_DB_PATH;
  if (envDbPath) {
    return envDbPath;
  }
  return path.join(getKinatikHome(), 'kinatik.db');
}

/**
 * Mask an API key for safe API responses without exposing the full credential.
 *
 * @param secret Raw API key string.
 * @returns Masked representation (e.g. `sk-••••39c2`) or empty string.
 */
export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}

/**
 * Validate structural graph invariants, enforcing the 8-connection maximum per block.
 *
 * @param nodes Canvas nodes in the workflow.
 * @param edges Directed edges connecting nodes.
 * @throws Error if any node exceeds MAX_NODE_PORTS connections or references a missing node.
 */
export function validateFlowGraph(nodes: FlowNode[], edges: FlowEdge[]): void {
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const portCountsByNodeId = new Map<string, number>();

  for (const edge of edges) {
    const sourceNode = nodesById.get(edge.from);
    const targetNode = nodesById.get(edge.to);
    if (!sourceNode || !targetNode) {
      throw new Error(`Edge '${edge.id}' references an unknown node (${edge.from} -> ${edge.to}).`);
    }
    if (edge.from === edge.to) {
      throw new Error(`Self-loop is not allowed on node '${edge.from}'.`);
    }
    const pairValidation = isValidEdgePair(sourceNode.kind, targetNode.kind, edge.edgeKind);
    if (!pairValidation.valid) {
      throw new Error(pairValidation.reason || 'Invalid block connection.');
    }
    if (edge.edgeKind === 'feedback') {
      const feedbackValidation = validateFeedbackConnection(nodes, edges, edge.from, edge.to, edge.id);
      if (!feedbackValidation.valid) {
        throw new Error(feedbackValidation.reason || 'Invalid feedback connection.');
      }
    }
    portCountsByNodeId.set(edge.from, (portCountsByNodeId.get(edge.from) ?? 0) + 1);
    portCountsByNodeId.set(edge.to, (portCountsByNodeId.get(edge.to) ?? 0) + 1);
  }

  for (const [nodeId, count] of portCountsByNodeId.entries()) {
    if (count > MAX_NODE_PORTS) {
      const node = nodesById.get(nodeId);
      throw new Error(
        `Block '${node?.label ?? nodeId}' has ${count} connections, exceeding the ${MAX_NODE_PORTS}-port limit.`
      );
    }
  }
}

/**
 * Local SQLite persistence layer for flows, block library, providers, API keys, users, and runs.
 */
export class KinatikStore {
  public readonly db: DatabaseSync;

  constructor(dbPath: string = getDefaultDbPath()) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedDefaultsIfEmpty();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS flows (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'General',
        status TEXT NOT NULL DEFAULT 'draft',
        nodes_json TEXT NOT NULL,
        edges_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS library_items (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        source TEXT NOT NULL,
        kind TEXT NOT NULL,
        shape TEXT,
        label TEXT NOT NULL,
        subtitle TEXT NOT NULL DEFAULT '',
        short_code TEXT,
        glyph TEXT NOT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        base_url TEXT NOT NULL,
        model TEXT NOT NULL,
        api_key TEXT NOT NULL DEFAULT '',
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        prefix TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS workspace_users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        role TEXT NOT NULL,
        password_hash TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS execution_runs (
        id TEXT PRIMARY KEY,
        flow_id TEXT NOT NULL,
        flow_name TEXT NOT NULL,
        mode TEXT NOT NULL,
        trigger_source TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        total_latency_ms INTEGER NOT NULL DEFAULT 0,
        current_step_index INTEGER NOT NULL DEFAULT -1,
        order_json TEXT NOT NULL DEFAULT '[]',
        steps_json TEXT NOT NULL DEFAULT '[]',
        final_output TEXT NOT NULL DEFAULT '',
        error TEXT
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mcp_connections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        config_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'disconnected',
        tools_json TEXT NOT NULL DEFAULT '[]',
        last_error TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_integrations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        config_json TEXT NOT NULL DEFAULT '{}',
        secret_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'unconfigured',
        last_tested_at TEXT,
        last_error TEXT,
        updated_at TEXT NOT NULL
      );

      -- Schema addition: persists pending YES confirmations across WhatsApp/Teams/Slack until confirmed or expired.
      CREATE TABLE IF NOT EXISTS pending_confirmations (
        id TEXT PRIMARY KEY,
        channel TEXT NOT NULL,
        sender_key TEXT NOT NULL,
        reply_target TEXT NOT NULL,
        flow_id TEXT NOT NULL,
        flow_name TEXT NOT NULL,
        trigger_node_id TEXT NOT NULL,
        original_message TEXT NOT NULL,
        input_payload_json TEXT NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}',
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      -- Schema addition: stores uploaded input attachments and generated output assets metadata.
      CREATE TABLE IF NOT EXISTS flow_assets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        kind TEXT NOT NULL,
        local_path TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    // Backward-compatible schema migration for existing execution_runs tables adding output_assets_json.
    try {
      this.db.exec("ALTER TABLE execution_runs ADD COLUMN output_assets_json TEXT NOT NULL DEFAULT '[]'");
    } catch {
      // Column already exists on upgraded databases.
    }

    // Backward-compatible schema migration for existing workspace_users adding salted scrypt password hashes.
    try {
      this.db.exec('ALTER TABLE workspace_users ADD COLUMN password_hash TEXT');
    } catch {
      // Column already exists on upgraded databases.
    }

    // Migration: remove legacy passwordless dummy starter users seeded by older versions without affecting real accounts.
    try {
      this.db.exec(`
        DELETE FROM workspace_users
        WHERE password_hash IS NULL
          AND (
            (name = 'Local Owner' AND email = 'owner@localhost') OR
            (name = 'Workflow Editor' AND email = 'editor@localhost') OR
            (name = 'Audit Viewer' AND email = 'viewer@localhost')
          )
      `);
    } catch {
      // Ignore cleanup errors on locked/read-only DBs.
    }
  }

  private seedDefaultsIfEmpty(): void {
    const now = new Date().toISOString();

    const libCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM library_items').get() as { cnt: number };
    if (libCount.cnt === 0) {
      this.seedLibrary(now);
    }
    this.ensureTriggerPresets(now);
    this.ensurePrebuiltAgents(now);
    this.ensureBuiltinConnectors(now);

    // Do not pre-seed placeholder AI models or dummy workspace users so new workspaces start clean.
    // Users create their own Admin account on Sign Up (existing local flows remain preserved).
  }

  private seedLibrary(now: string): void {
    // Only functional system primitives (prebuilt agents/skills & triggers) are seeded;
    // MCP servers, Rules, and Saved Prompts stay strictly user-created.
    const items: Array<Omit<LibraryItem, 'createdAt'>> = [
      {
        id: 'lib_agent_triage',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Router Agent',
        subtitle: 'Tool-capable executor',
        glyph: 'agent',
        systemPrompt: 'You are an autonomous workflow agent. Execute requested actions directly using attached MCP tools when available.',
      },
      {
        id: 'lib_agent_draft',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Composer Agent',
        subtitle: 'Synthesizes responses',
        glyph: 'draft',
        systemPrompt: 'Generate a concise, accurate response grounded in upstream context and attached rules.',
      },
      {
        id: 'lib_agent_qa',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Verifier Agent',
        subtitle: 'Audits policy & schema',
        glyph: 'qa',
        systemPrompt: 'Verify the upstream output against attached rules and formatting constraints.',
      },
      {
        id: 'lib_skill_json',
        category: 'skills',
        source: 'prebuilt',
        kind: 'skill',
        shape: 'square',
        label: 'Strict JSON',
        subtitle: 'Typed JSON output',
        glyph: 'skill',
        fullText: 'Return strictly valid JSON without surrounding markdown code fences.',
      },
      {
        id: 'lib_skill_summary',
        category: 'skills',
        source: 'prebuilt',
        kind: 'skill',
        shape: 'square',
        label: 'Concise Digest',
        subtitle: 'Bullet summary',
        glyph: 'skill',
        fullText: 'Summarize key findings in at most 3 concise bullet points.',
      },
      {
        id: 'lib_trig_whatsapp',
        category: 'triggers',
        source: 'prebuilt',
        kind: 'trigger',
        shape: 'circle',
        label: 'Input Trigger · WhatsApp',
        subtitle: 'Message trigger + YES confirm',
        glyph: 'whatsapp',
        triggerConfig: {
          type: 'whatsapp',
          hookSlug: 'whatsapp-inbound',
          messageMatchMode: 'contains',
          messagePattern: '',
          enabled: true,
        },
      },
      {
        id: 'lib_trig_teams',
        category: 'triggers',
        source: 'prebuilt',
        kind: 'trigger',
        shape: 'circle',
        label: 'Input Trigger · Teams',
        subtitle: 'Message trigger + YES confirm',
        glyph: 'teams',
        triggerConfig: {
          type: 'teams',
          hookSlug: 'teams-inbound',
          messageMatchMode: 'contains',
          messagePattern: '',
          enabled: true,
        },
      },
      {
        id: 'lib_trig_slack',
        category: 'triggers',
        source: 'prebuilt',
        kind: 'trigger',
        shape: 'circle',
        label: 'Input Trigger · Slack',
        subtitle: 'Message trigger + YES confirm',
        glyph: 'slack',
        triggerConfig: {
          type: 'slack',
          hookSlug: 'slack-inbound',
          messageMatchMode: 'contains',
          messagePattern: '',
          enabled: true,
        },
      },
      {
        id: 'lib_trig_email',
        category: 'triggers',
        source: 'prebuilt',
        kind: 'trigger',
        shape: 'circle',
        label: 'Input Trigger · Email',
        subtitle: 'Flexible IMAP / Email rules',
        glyph: 'email',
        triggerConfig: {
          type: 'email',
          hookSlug: 'email-inbound',
          emailRuleMatch: 'all',
          emailRules: [],
          enabled: true,
        },
      },
      {
        id: 'lib_trig_api',
        category: 'triggers',
        source: 'prebuilt',
        kind: 'trigger',
        shape: 'circle',
        label: 'Input Trigger · API',
        subtitle: 'HTTP POST endpoint',
        glyph: 'api',
        triggerConfig: { type: 'api', hookSlug: 'local-hook', requireApiKey: false, enabled: true },
      },
      {
        id: 'lib_trig_schedule',
        category: 'triggers',
        source: 'prebuilt',
        kind: 'trigger',
        shape: 'circle',
        label: 'Input Trigger · Schedule',
        subtitle: 'One-time / Periodic',
        glyph: 'schedule',
        triggerConfig: { type: 'schedule', scheduleMode: 'periodic', cron: '0 8 * * *', enabled: false },
      },
    ];

    const stmt = this.db.prepare(`
      INSERT INTO library_items (id, category, source, kind, shape, label, subtitle, short_code, glyph, config_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      stmt.run(
        item.id,
        item.category,
        item.source,
        item.kind,
        item.shape ?? 'circle',
        item.label,
        item.subtitle,
        item.shortCode ?? null,
        item.glyph,
        JSON.stringify({
          fullText: item.fullText,
          systemPrompt: item.systemPrompt,
          format: item.format,
          sourceUrl: item.sourceUrl,
          mcpConfig: item.mcpConfig,
          triggerConfig: item.triggerConfig,
        }),
        now
      );
    }
  }

  /**
   * Ensure newer built-in channel trigger presets (Teams, Slack, Email) exist even in
   * pre-existing local SQLite databases seeded by earlier versions.
   */
  private ensureTriggerPresets(now: string): void {
    const presets: Array<Omit<LibraryItem, 'createdAt'>> = [
      {
        id: 'lib_trig_teams',
        category: 'triggers',
        source: 'prebuilt',
        kind: 'trigger',
        shape: 'circle',
        label: 'Input Trigger · Teams',
        subtitle: 'Message trigger + YES confirm',
        glyph: 'teams',
        triggerConfig: {
          type: 'teams',
          hookSlug: 'teams-inbound',
          messageMatchMode: 'contains',
          messagePattern: '',
          enabled: true,
        },
      },
      {
        id: 'lib_trig_slack',
        category: 'triggers',
        source: 'prebuilt',
        kind: 'trigger',
        shape: 'circle',
        label: 'Input Trigger · Slack',
        subtitle: 'Message trigger + YES confirm',
        glyph: 'slack',
        triggerConfig: {
          type: 'slack',
          hookSlug: 'slack-inbound',
          messageMatchMode: 'contains',
          messagePattern: '',
          enabled: true,
        },
      },
      {
        id: 'lib_trig_email',
        category: 'triggers',
        source: 'prebuilt',
        kind: 'trigger',
        shape: 'circle',
        label: 'Input Trigger · Email',
        subtitle: 'Flexible IMAP / Email rules',
        glyph: 'email',
        triggerConfig: {
          type: 'email',
          hookSlug: 'email-inbound',
          emailRuleMatch: 'all',
          emailRules: [],
          enabled: true,
        },
      },
    ];

    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO library_items (id, category, source, kind, shape, label, subtitle, short_code, glyph, config_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of presets) {
      stmt.run(
        item.id,
        item.category,
        item.source,
        item.kind,
        item.shape ?? 'circle',
        item.label,
        item.subtitle,
        null,
        item.glyph,
        JSON.stringify({ triggerConfig: item.triggerConfig }),
        now
      );
    }
  }

  /**
   * Ensure specialized prebuilt Agents (Code, Tester, Designer, Reviewer, Architect, etc.)
   * are present in both fresh and previously initialized local SQLite databases.
   */
  private ensurePrebuiltAgents(now: string): void {
    const agents: Array<Omit<LibraryItem, 'createdAt'>> = [
      {
        id: 'lib_agent_coder',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Code Agent',
        subtitle: 'Writes, refactors & debugs code',
        shortCode: 'CODE',
        glyph: 'coder',
        systemPrompt:
          'You are an expert senior software engineer. Write clean, production-ready, well-typed code, diagnose bugs from diffs or stack traces, and verify changes cleanly using connected tools without unrelated refactors.',
      },
      {
        id: 'lib_agent_tester',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Tester Agent',
        subtitle: 'Unit/E2E tests & edge cases',
        shortCode: 'TEST',
        glyph: 'tester',
        systemPrompt:
          'You are a QA & Test Automation Engineer. Design thorough unit, integration, and edge-case test cases, run test suites via connected tools, catch regressions, and report clear pass/fail evidence.',
      },
      {
        id: 'lib_agent_designer',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Designer Agent',
        subtitle: 'UI/UX layouts, tokens & visuals',
        shortCode: 'UI',
        glyph: 'designer',
        systemPrompt:
          'You are a senior UI/UX & Product Designer. Craft crisp component hierarchies, accessible layouts, spacing/color tokens, and clear microcopy, and use generate_image when visual mockups or illustrations are requested.',
      },
      {
        id: 'lib_agent_reviewer',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Code Reviewer Agent',
        subtitle: 'PR audits & bug detection',
        shortCode: 'REV',
        glyph: 'reviewer',
        systemPrompt:
          'You are a principal code reviewer. Inspect pull requests and diffs for correctness issues, edge cases, security risks, code duplication, and missing tests; provide concise, actionable feedback.',
      },
      {
        id: 'lib_agent_architect',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Architect Agent',
        subtitle: 'System specs, schemas & APIs',
        shortCode: 'ARCH',
        glyph: 'architect',
        systemPrompt:
          'You are a principal solution architect. Translate requirements into clear API contracts, database schemas, service boundaries, and phased implementation plans without over-engineering.',
      },
      {
        id: 'lib_agent_researcher',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Researcher Agent',
        subtitle: 'Deep investigation & synthesis',
        shortCode: 'RES',
        glyph: 'researcher',
        systemPrompt:
          'You are a meticulous technical & product researcher. Analyze attached files, upstream context, and connected search/docs tools, verify claims carefully, and deliver structured summaries.',
      },
      {
        id: 'lib_agent_devops',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'DevOps Agent',
        subtitle: 'CI/CD, Docker, builds & logs',
        shortCode: 'OPS',
        glyph: 'devops',
        systemPrompt:
          'You are a senior DevOps & SRE engineer. Inspect build logs, containers, scripts, and runtime health via connected tools, isolate root causes cleanly, and never run destructive operations without confirmation.',
      },
      {
        id: 'lib_agent_data',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Data Analyst Agent',
        subtitle: 'CSVs, metrics & SQL insights',
        shortCode: 'DATA',
        glyph: 'data',
        systemPrompt:
          'You are a senior data analyst. Analyze datasets, CSVs, SQL query results, and execution logs accurately, highlight trends or anomalies, and never invent numbers.',
      },
      {
        id: 'lib_agent_security',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Security Auditor Agent',
        subtitle: 'Auth, secrets & vulnerability audit',
        shortCode: 'SEC',
        glyph: 'security',
        systemPrompt:
          'You are an application security auditor. Inspect code, configs, and inputs for hardcoded secrets, injection flaws, broken authz/authn, and SSRF hazards, ranking findings by severity with concrete fixes.',
      },
      {
        id: 'lib_agent_writer',
        category: 'agents',
        source: 'prebuilt',
        kind: 'agent',
        shape: 'circle',
        label: 'Docs & Copy Agent',
        subtitle: 'Release notes, specs & copy',
        shortCode: 'DOC',
        glyph: 'writer',
        systemPrompt:
          'You are a technical and product writer. Distill technical context into clear documentation, release notes, bug summaries, or customer-ready messages cleanly.',
      },
    ];

    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO library_items (id, category, source, kind, shape, label, subtitle, short_code, glyph, config_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of agents) {
      stmt.run(
        item.id,
        item.category,
        item.source,
        item.kind,
        item.shape ?? 'circle',
        item.label,
        item.subtitle,
        item.shortCode ?? null,
        item.glyph,
        JSON.stringify({ systemPrompt: item.systemPrompt }),
        now
      );
    }
  }

  /**
   * Ensure built-in native app connectors (such as the multi-recipient WhatsApp Connector)
   * are available in Studio even on existing workspaces.
   */
  private ensureBuiltinConnectors(now: string): void {
    const waConfig: McpBlockConfig = {
      transport: 'whatsapp',
      discoveredTools: [
        'whatsapp_send_template_bulk',
        'whatsapp_send_message',
        'whatsapp_list_recipients',
      ],
      whatsappRecipients: [],
      whatsappTemplateHint: '',
    };
    this.db
      .prepare(
        `INSERT OR IGNORE INTO library_items (id, category, source, kind, shape, label, subtitle, short_code, glyph, config_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'lib_mcp_whatsapp',
        'mcp',
        'prebuilt',
        'mcp',
        'circle',
        'WhatsApp Connector',
        'AI templates & multi-recipient send',
        'WA',
        'whatsapp',
        JSON.stringify({ mcpConfig: waConfig }),
        now
      );
  }

  public listFlows(): FlowListItem[] {
    const rows = this.db.prepare('SELECT * FROM flows ORDER BY updated_at DESC').all() as Array<{
      id: string;
      name: string;
      description: string;
      category: string;
      status: FlowStatus;
      nodes_json: string;
      updated_at: string;
    }>;

    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    return rows.map((row) => {
      const nodes = JSON.parse(row.nodes_json) as FlowNode[];
      const triggerNode = nodes.find((n) => n.kind === 'trigger');
      const mcpNodes = nodes.filter((n) => n.kind === 'mcp');

      let triggerLabel = 'Manual';
      if (triggerNode?.triggerConfig?.type === 'whatsapp') triggerLabel = 'WhatsApp';
      else if (triggerNode?.triggerConfig?.type === 'api') triggerLabel = 'Local API';
      else if (triggerNode?.triggerConfig?.type === 'schedule') {
        triggerLabel =
          triggerNode.triggerConfig.scheduleMode === 'once' ? 'Schedule (One-time)' : 'Schedule (Periodic)';
      } else if (triggerNode) {
        triggerLabel = triggerNode.label;
      }

      const mcpSummary =
        mcpNodes.length > 0 ? mcpNodes.map((m) => m.label).join(', ') : `${nodes.length} nodes`;

      const stats = this.db
        .prepare(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errs,
                  AVG(CASE WHEN total_latency_ms > 0 THEN total_latency_ms ELSE NULL END) AS avg_ms
           FROM execution_runs
           WHERE flow_id = ? AND started_at >= ?`
        )
        .get(row.id, since24h) as { total: number; errs: number | null; avg_ms: number | null };

      const total = stats.total || 0;
      const errs = stats.errs || 0;
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        category: row.category,
        status: row.status,
        nodeCount: nodes.length,
        triggerLabel,
        mcpSummary,
        avgLatencyMs: stats.avg_ms != null ? Math.round(stats.avg_ms) : null,
        errorRatePct: total > 0 ? Number(((errs / total) * 100).toFixed(1)) : 0,
        runCount24h: total,
        updatedAt: row.updated_at,
      };
    });
  }

  public getFlow(id: string): FlowRecord | null {
    const row = this.db.prepare('SELECT * FROM flows WHERE id = ?').get(id) as
      | {
          id: string;
          name: string;
          description: string;
          category: string;
          status: FlowStatus;
          nodes_json: string;
          edges_json: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      category: row.category,
      status: row.status,
      nodes: JSON.parse(row.nodes_json) as FlowNode[],
      edges: normalizeFlowEdges(JSON.parse(row.edges_json) as FlowEdge[]),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public saveFlow(flow: Omit<FlowRecord, 'createdAt' | 'updatedAt'> & Partial<Pick<FlowRecord, 'createdAt' | 'updatedAt'>>): FlowRecord {
    const normalizedEdges = normalizeFlowEdges(flow.edges);
    validateFlowGraph(flow.nodes, normalizedEdges);
    const existing = this.getFlow(flow.id);
    const now = new Date().toISOString();
    const record: FlowRecord = {
      id: flow.id,
      name: flow.name,
      description: flow.description ?? '',
      category: flow.category ?? 'General',
      status: flow.status ?? 'draft',
      nodes: flow.nodes,
      edges: normalizedEdges,
      createdAt: existing?.createdAt ?? flow.createdAt ?? now,
      updatedAt: now,
    };

    this.db
      .prepare(
        `INSERT INTO flows (id, name, description, category, status, nodes_json, edges_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           category = excluded.category,
           status = excluded.status,
           nodes_json = excluded.nodes_json,
           edges_json = excluded.edges_json,
           updated_at = excluded.updated_at`
      )
      .run(
        record.id,
        record.name,
        record.description,
        record.category,
        record.status,
        JSON.stringify(record.nodes),
        JSON.stringify(record.edges),
        record.createdAt,
        record.updatedAt
      );

    return record;
  }

  /** Delete a workflow along with its execution history and pending chat confirmations. */
  public deleteFlow(id: string): boolean {
    const res = this.db.prepare('DELETE FROM flows WHERE id = ?').run(id);
    if (Number(res.changes) > 0) {
      this.db.prepare('DELETE FROM execution_runs WHERE flow_id = ?').run(id);
      this.db.prepare('DELETE FROM pending_confirmations WHERE flow_id = ?').run(id);
      return true;
    }
    return false;
  }

  /** Locate a flow containing a matching trigger hook slug for API or messaging/email channels. */
  public findFlowByHookSlug(type: TriggerType, slug: string): { flow: FlowRecord; triggerNode: FlowNode } | null {
    const rows = this.db.prepare('SELECT id FROM flows').all() as Array<{ id: string }>;
    for (const row of rows) {
      const flow = this.getFlow(row.id);
      if (!flow) continue;
      for (const node of flow.nodes) {
        if (node.kind === 'trigger' && node.triggerConfig?.type === type) {
          const matchesSlug = node.triggerConfig.hookSlug === slug || flow.id === slug;
          if (matchesSlug) {
            return { flow, triggerNode: node };
          }
        }
      }
    }
    return null;
  }

  public listLibraryItems(category?: string): LibraryItem[] {
    const sql = category
      ? 'SELECT * FROM library_items WHERE category = ? ORDER BY created_at DESC'
      : 'SELECT * FROM library_items ORDER BY created_at DESC';
    const rows = (category ? this.db.prepare(sql).all(category) : this.db.prepare(sql).all()) as Array<{
      id: string;
      category: LibraryItem['category'];
      source: LibraryItem['source'];
      kind: LibraryItem['kind'];
      shape: LibraryItem['shape'];
      label: string;
      subtitle: string;
      short_code: string | null;
      glyph: string;
      config_json: string;
      created_at: string;
    }>;

    return rows.map((r) => {
      const extra = JSON.parse(r.config_json || '{}') as Partial<LibraryItem>;
      return {
        id: r.id,
        category: r.category,
        source: r.source,
        kind: r.kind,
        shape: r.shape ?? 'circle',
        label: r.label,
        subtitle: r.subtitle,
        shortCode: r.short_code ?? undefined,
        glyph: r.glyph,
        fullText: extra.fullText,
        systemPrompt: extra.systemPrompt,
        format: extra.format,
        sourceUrl: extra.sourceUrl,
        mcpConfig: extra.mcpConfig,
        triggerConfig: extra.triggerConfig,
        createdAt: r.created_at,
      };
    });
  }

  public createLibraryItem(
    input: Omit<LibraryItem, 'id' | 'createdAt'> & { id?: string }
  ): LibraryItem {
    const id = input.id || `lib_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const item: LibraryItem = {
      ...input,
      id,
      createdAt: now,
    };

    this.db
      .prepare(
        `INSERT INTO library_items (id, category, source, kind, shape, label, subtitle, short_code, glyph, config_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        item.id,
        item.category,
        item.source,
        item.kind,
        item.shape ?? 'circle',
        item.label,
        item.subtitle,
        item.shortCode ?? null,
        item.glyph,
        JSON.stringify({
          fullText: item.fullText,
          systemPrompt: item.systemPrompt,
          format: item.format,
          sourceUrl: item.sourceUrl,
          mcpConfig: item.mcpConfig,
          triggerConfig: item.triggerConfig,
        }),
        now
      );

    return item;
  }

  public deleteLibraryItem(id: string): boolean {
    const res = this.db.prepare('DELETE FROM library_items WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public listProviders(includeSecrets = false): ProviderConfig[] {
    const rows = this.db.prepare('SELECT * FROM providers ORDER BY is_default DESC, created_at ASC').all() as Array<{
      id: string;
      name: string;
      kind: ProviderKind;
      base_url: string;
      model: string;
      api_key: string;
      is_default: number;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      baseUrl: r.base_url,
      model: r.model,
      apiKey: includeSecrets ? r.api_key : maskSecret(r.api_key),
      hasKey: r.api_key.trim().length > 0,
      isDefault: r.is_default === 1,
      createdAt: r.created_at,
    }));
  }

  public getRawProvider(id: string): ProviderConfig | null {
    const row = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as
      | {
          id: string;
          name: string;
          kind: ProviderKind;
          base_url: string;
          model: string;
          api_key: string;
          is_default: number;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      baseUrl: row.base_url,
      model: row.model,
      apiKey: row.api_key,
      hasKey: row.api_key.trim().length > 0,
      isDefault: row.is_default === 1,
      createdAt: row.created_at,
    };
  }

  public getDefaultRawProvider(): ProviderConfig | null {
    const row = this.db.prepare('SELECT * FROM providers ORDER BY is_default DESC, created_at ASC LIMIT 1').get() as
      | { id: string }
      | undefined;
    return row ? this.getRawProvider(row.id) : null;
  }

  public upsertProvider(input: {
    id?: string;
    name: string;
    kind: ProviderKind;
    baseUrl: string;
    model: string;
    apiKey?: string;
    cloneKeyFromProviderId?: string;
    isDefault?: boolean;
  }): ProviderConfig {
    const id = input.id || `prov_${crypto.randomUUID().slice(0, 8)}`;
    const existing = this.getRawProvider(id);
    const cloneSource = input.cloneKeyFromProviderId ? this.getRawProvider(input.cloneKeyFromProviderId) : null;
    const now = new Date().toISOString();

    if (input.isDefault) {
      this.db.prepare('UPDATE providers SET is_default = 0').run();
    }

    // Preserve existing key when editing with blank/masked input, or reuse sibling key when cloning a provider entry.
    const nextKey =
      input.apiKey !== undefined && input.apiKey.trim().length > 0 && !input.apiKey.includes('••••')
        ? input.apiKey.trim()
        : (existing?.apiKey || cloneSource?.apiKey || '');

    this.db
      .prepare(
        `INSERT INTO providers (id, name, kind, base_url, model, api_key, is_default, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           kind = excluded.kind,
           base_url = excluded.base_url,
           model = excluded.model,
           api_key = excluded.api_key,
           is_default = excluded.is_default`
      )
      .run(
        id,
        input.name,
        input.kind,
        input.baseUrl,
        input.model,
        nextKey,
        input.isDefault ? 1 : 0,
        existing?.createdAt ?? now
      );

    const saved = this.getRawProvider(id)!;
    return {
      ...saved,
      apiKey: maskSecret(saved.apiKey),
    };
  }

  public deleteProvider(id: string): boolean {
    const res = this.db.prepare('DELETE FROM providers WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public listApiKeys(): WorkspaceApiKey[] {
    const rows = this.db.prepare('SELECT id, name, prefix, created_at, last_used_at FROM api_keys ORDER BY created_at DESC').all() as Array<{
      id: string;
      name: string;
      prefix: string;
      created_at: string;
      last_used_at: string | null;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      prefix: r.prefix,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
    }));
  }

  public createApiKey(name: string): { key: WorkspaceApiKey; plaintextKey: string } {
    const id = `key_${crypto.randomUUID().slice(0, 8)}`;
    const random = crypto.randomBytes(24).toString('hex');
    const plaintextKey = `kf_live_${random}`;
    const keyHash = crypto.createHash('sha256').update(plaintextKey).digest('hex');
    const prefix = `${plaintextKey.slice(0, 12)}...${plaintextKey.slice(-4)}`;
    const now = new Date().toISOString();

    this.db
      .prepare('INSERT INTO api_keys (id, name, key_hash, prefix, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, NULL)')
      .run(id, name, keyHash, prefix, now);

    return {
      key: { id, name, prefix, createdAt: now, lastUsedAt: null },
      plaintextKey,
    };
  }

  public verifyApiKey(plaintextKey: string): boolean {
    if (!plaintextKey) return false;
    const keyHash = crypto.createHash('sha256').update(plaintextKey.trim()).digest('hex');
    const row = this.db.prepare('SELECT id FROM api_keys WHERE key_hash = ?').get(keyHash) as { id: string } | undefined;
    if (!row) return false;
    this.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
    return true;
  }

  public deleteApiKey(id: string): boolean {
    const res = this.db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  /**
   * Hash a plaintext password with a random 16-byte per-user salt via scrypt (`salt:hash`).
   */
  private hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  /**
   * Verify a plaintext password against a stored `salt:hash` string in constant time.
   */
  private verifyPassword(password: string, storedHash: string | null | undefined): boolean {
    if (!storedHash || !storedHash.includes(':')) return false;
    const [salt, expectedHex] = storedHash.split(':');
    if (!salt || !expectedHex) return false;
    try {
      const actualBuf = crypto.scryptSync(password, salt, 64);
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      if (actualBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(actualBuf, expectedBuf);
    } catch {
      return false;
    }
  }

  private mapUserRow(row: {
    id: string;
    name: string;
    email: string;
    role: WorkspaceRole;
    password_hash?: string | null;
    created_at: string;
  }): WorkspaceUser {
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      hasPassword: Boolean(row.password_hash && row.password_hash.trim()),
      createdAt: row.created_at,
    };
  }

  public listUsers(): WorkspaceUser[] {
    const rows = this.db.prepare('SELECT * FROM workspace_users ORDER BY created_at ASC').all() as Array<{
      id: string;
      name: string;
      email: string;
      role: WorkspaceRole;
      password_hash?: string | null;
      created_at: string;
    }>;
    return rows.map((row) => this.mapUserRow(row));
  }

  public getUserById(id: string): WorkspaceUser | null {
    const row = this.db.prepare('SELECT * FROM workspace_users WHERE id = ?').get(id) as
      | { id: string; name: string; email: string; role: WorkspaceRole; password_hash?: string | null; created_at: string }
      | undefined;
    return row ? this.mapUserRow(row) : null;
  }

  public getUserByEmail(email: string): WorkspaceUser | null {
    const normalizedEmail = email.trim().toLowerCase();
    const row = this.db
      .prepare('SELECT * FROM workspace_users WHERE LOWER(email) = ? LIMIT 1')
      .get(normalizedEmail) as
      | { id: string; name: string; email: string; role: WorkspaceRole; password_hash?: string | null; created_at: string }
      | undefined;
    return row ? this.mapUserRow(row) : null;
  }

  /**
   * Create a new workspace account with optional scrypt password hash and normalized email.
   *
   * @throws Error if an account with the normalized email already exists.
   */
  public createUser(input: {
    name: string;
    email: string;
    role: WorkspaceRole;
    password?: string;
  }): WorkspaceUser {
    const normalizedEmail = input.email.trim().toLowerCase();
    if (this.getUserByEmail(normalizedEmail)) {
      throw new Error('An account with this email already exists.');
    }
    const id = `usr_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const passwordHash = input.password ? this.hashPassword(input.password) : null;
    this.db
      .prepare('INSERT INTO workspace_users (id, name, email, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, input.name.trim(), normalizedEmail, input.role, passwordHash, now);
    return {
      id,
      name: input.name.trim(),
      email: normalizedEmail,
      role: input.role,
      hasPassword: Boolean(passwordHash),
      createdAt: now,
    };
  }

  /**
   * Authenticate an account by email and password against its stored scrypt hash.
   */
  public authenticateUser(email: string, password: string): WorkspaceUser | null {
    const normalizedEmail = email.trim().toLowerCase();
    const row = this.db
      .prepare('SELECT * FROM workspace_users WHERE LOWER(email) = ? LIMIT 1')
      .get(normalizedEmail) as
      | { id: string; name: string; email: string; role: WorkspaceRole; password_hash?: string | null; created_at: string }
      | undefined;
    if (!row || !this.verifyPassword(password, row.password_hash)) {
      return null;
    }
    return this.mapUserRow(row);
  }

  public updateUserPassword(id: string, newPassword: string): WorkspaceUser | null {
    const passwordHash = this.hashPassword(newPassword);
    this.db.prepare('UPDATE workspace_users SET password_hash = ? WHERE id = ?').run(passwordHash, id);
    return this.getUserById(id);
  }

  public updateUserRole(id: string, role: WorkspaceRole): WorkspaceUser | null {
    this.db.prepare('UPDATE workspace_users SET role = ? WHERE id = ?').run(role, id);
    return this.getUserById(id);
  }

  public deleteUser(id: string): boolean {
    this.db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(id);
    const res = this.db.prepare('DELETE FROM workspace_users WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  /** Issue a 30-day session token for an authenticated user. */
  public createSession(userId: string): { token: string; expiresAt: string } {
    const token = `kns_${crypto.randomBytes(24).toString('hex')}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    this.db
      .prepare('INSERT INTO user_sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(token, userId, expiresAt, now.toISOString());
    return { token, expiresAt };
  }

  /** Resolve a session token to its non-expired WorkspaceUser, purging expired tokens. */
  public getSessionUser(token: string | undefined | null): WorkspaceUser | null {
    if (!token || !token.trim()) return null;
    const row = this.db
      .prepare('SELECT user_id, expires_at FROM user_sessions WHERE token = ?')
      .get(token.trim()) as { user_id: string; expires_at: string } | undefined;
    if (!row) return null;
    if (Date.parse(row.expires_at) <= Date.now()) {
      this.db.prepare('DELETE FROM user_sessions WHERE token = ?').run(token.trim());
      return null;
    }
    return this.getUserById(row.user_id);
  }

  public deleteSession(token: string | undefined | null): void {
    if (!token || !token.trim()) return;
    this.db.prepare('DELETE FROM user_sessions WHERE token = ?').run(token.trim());
  }

  public saveExecutionRun(run: ExecutionRun): void {
    this.db
      .prepare(
        `INSERT INTO execution_runs (
           id, flow_id, flow_name, mode, trigger_source, status,
           started_at, finished_at, total_latency_ms, current_step_index,
           order_json, steps_json, final_output, output_assets_json, error
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           finished_at = excluded.finished_at,
           total_latency_ms = excluded.total_latency_ms,
           current_step_index = excluded.current_step_index,
           order_json = excluded.order_json,
           steps_json = excluded.steps_json,
           final_output = excluded.final_output,
           output_assets_json = excluded.output_assets_json,
           error = excluded.error`
      )
      .run(
        run.id,
        run.flowId,
        run.flowName,
        run.mode,
        run.triggerSource,
        run.status,
        run.startedAt,
        run.finishedAt,
        run.totalLatencyMs,
        run.currentStepIndex,
        JSON.stringify(run.order),
        JSON.stringify(run.steps),
        run.finalOutput,
        JSON.stringify(run.outputAssets ?? []),
        run.error ?? null
      );
  }

  /** Persist metadata for an uploaded or generated local workflow asset. */
  public saveAsset(asset: FlowAsset): FlowAsset {
    this.db
      .prepare(
        `INSERT INTO flow_assets (id, name, mime_type, size_bytes, kind, local_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           mime_type = excluded.mime_type,
           size_bytes = excluded.size_bytes,
           kind = excluded.kind,
           local_path = excluded.local_path`
      )
      .run(asset.id, asset.name, asset.mimeType, asset.sizeBytes, asset.kind, asset.localPath, asset.createdAt);
    return asset;
  }

  /** Look up a persisted workflow asset by ID for download or channel delivery. */
  public getAsset(id: string): FlowAsset | null {
    const row = this.db.prepare('SELECT * FROM flow_assets WHERE id = ?').get(id) as
      | {
          id: string;
          name: string;
          mime_type: string;
          size_bytes: number;
          kind: FlowAsset['kind'];
          local_path: string;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      kind: row.kind,
      localPath: row.local_path,
      createdAt: row.created_at,
    };
  }

  /** List recently uploaded or generated workflow assets so they can be reused from Studio. */
  public listAssets(limit = 100): FlowAsset[] {
    const rows = this.db
      .prepare('SELECT * FROM flow_assets ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{
      id: string;
      name: string;
      mime_type: string;
      size_bytes: number;
      kind: FlowAsset['kind'];
      local_path: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      mimeType: r.mime_type,
      sizeBytes: r.size_bytes,
      kind: r.kind,
      localPath: r.local_path,
      createdAt: r.created_at,
    }));
  }

  /**
   * Mark any `'running'` or `'paused'` execution runs in SQLite (optionally scoped to one flow)
   * as `'stopped'`. Called at server boot to heal stale rows left behind by a previous process exit
   * and when stopping all active/orphaned runs for a workflow.
   */
  public markOrphanedRunsStopped(flowId?: string): number {
    const sql = flowId
      ? "SELECT id, steps_json FROM execution_runs WHERE flow_id = ? AND status IN ('running', 'paused')"
      : "SELECT id, steps_json FROM execution_runs WHERE status IN ('running', 'paused')";
    const rows = (flowId ? this.db.prepare(sql).all(flowId) : this.db.prepare(sql).all()) as Array<{
      id: string;
      steps_json: string;
    }>;
    if (rows.length === 0) return 0;

    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      "UPDATE execution_runs SET status = 'stopped', finished_at = ?, steps_json = ? WHERE id = ?"
    );
    for (const r of rows) {
      const steps = JSON.parse(r.steps_json) as ExecutionRun['steps'];
      for (const s of steps) {
        if (s.status === 'pending' || s.status === 'running') {
          s.status = 'skipped';
        }
      }
      stmt.run(now, JSON.stringify(steps), r.id);
    }
    return rows.length;
  }

  public listExecutionRuns(flowId?: string, limit = 30): ExecutionRun[] {
    const sql = flowId
      ? 'SELECT * FROM execution_runs WHERE flow_id = ? ORDER BY started_at DESC LIMIT ?'
      : 'SELECT * FROM execution_runs ORDER BY started_at DESC LIMIT ?';
    const rows = (flowId ? this.db.prepare(sql).all(flowId, limit) : this.db.prepare(sql).all(limit)) as Array<{
      id: string;
      flow_id: string;
      flow_name: string;
      mode: ExecutionRun['mode'];
      trigger_source: string;
      status: ExecutionRun['status'];
      started_at: string;
      finished_at: string | null;
      total_latency_ms: number;
      current_step_index: number;
      order_json: string;
      steps_json: string;
      final_output: string;
      output_assets_json?: string;
      error: string | null;
    }>;

    return rows.map((r) => {
      const steps = JSON.parse(r.steps_json) as ExecutionRun['steps'];
      const outputAssets = JSON.parse(r.output_assets_json || '[]') as FlowAsset[];
      const rollup = rollupRunTelemetry(steps);
      return {
        id: r.id,
        flowId: r.flow_id,
        flowName: r.flow_name,
        mode: r.mode,
        triggerSource: r.trigger_source,
        status: r.status,
        startedAt: r.started_at,
        finishedAt: r.finished_at,
        totalLatencyMs: r.total_latency_ms,
        ...rollup,
        currentStepIndex: r.current_step_index,
        order: JSON.parse(r.order_json) as string[],
        steps,
        finalOutput: r.final_output,
        ...(outputAssets.length > 0 ? { outputAssets } : {}),
        error: r.error ?? undefined,
      };
    });
  }

  /**
   * Compute full per-workflow observability metrics (spend, free/unbilled state,
   * input/output/cached/reasoning token attribution, latency percentiles, model/node breakdowns,
   * trigger share, and 14-day trend series) strictly scoped to one workflow.
   *
   * @param flowId Target workflow identifier.
   * @returns Flow analytics payload or null if the workflow does not exist.
   */
  public getFlowAnalytics(flowId: string): FlowAnalytics | null {
    const flow = this.getFlow(flowId);
    if (!flow) return null;

    const runs = this.listExecutionRuns(flowId, 500);
    const providers = this.listProviders();
    const providerById = new Map(providers.map((p) => [p.id, p]));
    const defaultProvider = providers.find((p) => p.isDefault) ?? providers[0];
    const nodeById = new Map(flow.nodes.map((n) => [n.id, n]));

    const roundUsd = (v: number): number => Math.round(v * 1_000_000) / 1_000_000;
    const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;

    let runs24h = 0;
    let completedRuns = 0;
    let errorRuns = 0;
    let stoppedRuns = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCachedTokens = 0;
    let totalReasoningTokens = 0;
    let totalTokens = 0;
    let totalToolCalls = 0;
    let meteredSpendSum = 0;
    let hasMeteredCost = false;
    let hasFreeRuns = false;
    let hasUnknownPricing = false;
    const latencies: number[] = [];

    const triggerCounts = new Map<string, number>();

    interface ModelAccum {
      model: string;
      calls: number;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      reasoningTokens: number;
      tokens: number;
      meteredCost: number;
      hasMetered: boolean;
      hasFree: boolean;
      hasUnknown: boolean;
    }
    const modelMap = new Map<string, ModelAccum>();

    interface NodeAccum {
      nodeId: string;
      nodeLabel: string;
      kind: FlowNode['kind'];
      runs: number;
      errors: number;
      latencySum: number;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      reasoningTokens: number;
      totalTokens: number;
      meteredCost: number;
      hasMetered: boolean;
      hasFree: boolean;
      hasUnknown: boolean;
      toolCalls: number;
    }
    const nodeMap = new Map<string, NodeAccum>();

    // Prepare chronological 14-day window buckets ending today (UTC calendar date).
    const dailyBuckets = new Map<string, FlowDailyPoint>();
    const today = new Date();
    for (let offset = 13; offset >= 0; offset -= 1) {
      const bucketDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - offset));
      const key = bucketDate.toISOString().slice(0, 10);
      dailyBuckets.set(key, {
        date: key,
        runs: 0,
        errors: 0,
        costUsd: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        reasoningTokens: 0,
        tokens: 0,
      });
    }

    for (const run of runs) {
      const startedMs = new Date(run.startedAt).getTime();
      if (startedMs >= cutoff24h) runs24h += 1;
      if (run.status === 'completed') completedRuns += 1;
      else if (run.status === 'error') errorRuns += 1;
      else if (run.status === 'stopped') stoppedRuns += 1;

      if (run.totalLatencyMs > 0) latencies.push(run.totalLatencyMs);

      const runIn = run.totalInputTokens ?? 0;
      const runOut = run.totalOutputTokens ?? 0;
      const runCached = run.totalCachedTokens ?? 0;
      const runReasoning = run.totalReasoningTokens ?? 0;
      const runTok = run.totalTokens ?? 0;

      totalInputTokens += runIn;
      totalOutputTokens += runOut;
      totalCachedTokens += runCached;
      totalReasoningTokens += runReasoning;
      totalTokens += runTok;

      if (run.pricingStatus === 'metered' || run.pricingStatus === 'mixed') {
        if (typeof run.totalCostUsd === 'number' && run.totalCostUsd > 0) {
          meteredSpendSum += run.totalCostUsd;
          hasMeteredCost = true;
        }
      }
      if (run.pricingStatus === 'free' || run.pricingStatus === 'mixed') {
        hasFreeRuns = true;
      }
      if (run.pricingStatus === 'unknown' || run.pricingStatus === 'mixed') {
        hasUnknownPricing = true;
      }

      const trigKey = run.triggerSource || 'Manual';
      triggerCounts.set(trigKey, (triggerCounts.get(trigKey) ?? 0) + 1);

      const dayKey = run.startedAt.slice(0, 10);
      const bucket = dailyBuckets.get(dayKey);
      if (bucket) {
        bucket.runs += 1;
        if (run.status === 'error') bucket.errors += 1;
        bucket.inputTokens += runIn;
        bucket.outputTokens += runOut;
        bucket.cachedTokens += runCached;
        bucket.reasoningTokens += runReasoning;
        bucket.tokens += runTok;
        if (typeof run.totalCostUsd === 'number') {
          bucket.costUsd = roundUsd(bucket.costUsd + run.totalCostUsd);
        }
      }

      for (const s of run.steps) {
        totalToolCalls += s.toolCalls ?? 0;

        const existingNode = nodeMap.get(s.nodeId) ?? {
          nodeId: s.nodeId,
          nodeLabel: s.nodeLabel,
          kind: s.kind,
          runs: 0,
          errors: 0,
          latencySum: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
          meteredCost: 0,
          hasMetered: false,
          hasFree: false,
          hasUnknown: false,
          toolCalls: 0,
        };
        existingNode.nodeLabel = s.nodeLabel || existingNode.nodeLabel;
        if (s.status !== 'pending' && s.status !== 'skipped') {
          existingNode.runs += 1;
        }
        if (s.status === 'error') existingNode.errors += 1;
        existingNode.latencySum += s.latencyMs ?? 0;
        existingNode.inputTokens += s.inputTokens ?? 0;
        existingNode.outputTokens += s.outputTokens ?? 0;
        existingNode.cachedTokens += s.cachedTokens ?? 0;
        existingNode.reasoningTokens += s.reasoningTokens ?? 0;
        existingNode.totalTokens += s.tokensUsed ?? 0;
        existingNode.toolCalls += s.toolCalls ?? 0;
        if (s.pricingStatus === 'metered' && typeof s.costUsd === 'number') {
          existingNode.meteredCost += s.costUsd;
          existingNode.hasMetered = true;
        } else if (s.pricingStatus === 'free') {
          existingNode.hasFree = true;
        } else if ((s.tokensUsed ?? 0) > 0) {
          existingNode.hasUnknown = true;
        }
        nodeMap.set(s.nodeId, existingNode);

        if ((s.tokensUsed ?? 0) > 0 || Boolean(s.model)) {
          const flowNode = nodeById.get(s.nodeId);
          const fallbackModel =
            flowNode?.modelOverride ||
            (flowNode?.providerId ? providerById.get(flowNode.providerId)?.model : undefined) ||
            defaultProvider?.model ||
            'Unrecorded';
          const modelName = s.model || fallbackModel;

          const existingModel = modelMap.get(modelName) ?? {
            model: modelName,
            calls: 0,
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            reasoningTokens: 0,
            tokens: 0,
            meteredCost: 0,
            hasMetered: false,
            hasFree: false,
            hasUnknown: false,
          };
          existingModel.calls += 1;
          existingModel.inputTokens += s.inputTokens ?? 0;
          existingModel.outputTokens += s.outputTokens ?? 0;
          existingModel.cachedTokens += s.cachedTokens ?? 0;
          existingModel.reasoningTokens += s.reasoningTokens ?? 0;
          existingModel.tokens += s.tokensUsed ?? 0;
          if (s.pricingStatus === 'metered' && typeof s.costUsd === 'number') {
            existingModel.meteredCost += s.costUsd;
            existingModel.hasMetered = true;
          } else if (s.pricingStatus === 'free') {
            existingModel.hasFree = true;
          } else {
            existingModel.hasUnknown = true;
          }
          modelMap.set(modelName, existingModel);
        }
      }
    }

    const totalRuns = runs.length;
    const avgLatencyMs =
      latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
    const sortedLat = [...latencies].sort((a, b) => a - b);
    const p95LatencyMs =
      sortedLat.length > 0 ? sortedLat[Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95))] : 0;

    const totalCostUsd: number | null = hasMeteredCost
      ? roundUsd(meteredSpendSum)
      : hasUnknownPricing && !hasFreeRuns
        ? null
        : 0;
    const avgCostPerRunUsd: number | null =
      totalCostUsd === null || totalRuns === 0 ? null : roundUsd(totalCostUsd / totalRuns);
    const lastRunCostUsd: number | null = totalRuns > 0 ? (runs[0].totalCostUsd ?? null) : 0;

    const costByModel: FlowModelCostMetric[] = Array.from(modelMap.values())
      .map((m) => {
        const pricingStatus: FlowModelCostMetric['pricingStatus'] = m.hasMetered
          ? 'metered'
          : m.hasUnknown
            ? 'unknown'
            : 'free';
        const costUsd = pricingStatus === 'metered' ? roundUsd(m.meteredCost) : pricingStatus === 'free' ? 0 : null;
        return {
          model: m.model,
          calls: m.calls,
          inputTokens: m.inputTokens,
          outputTokens: m.outputTokens,
          cachedTokens: m.cachedTokens,
          reasoningTokens: m.reasoningTokens,
          tokens: m.tokens,
          costUsd,
          pricingStatus,
          sharePct:
            meteredSpendSum > 0 && costUsd !== null ? Math.round((costUsd / meteredSpendSum) * 1000) / 10 : 0,
          tokenSharePct: totalTokens > 0 ? Math.round((m.tokens / totalTokens) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => b.tokens - a.tokens || b.calls - a.calls);

    const nodePerformance: FlowNodePerfMetric[] = Array.from(nodeMap.values())
      .map((n) => {
        let pricingStatus: FlowNodePerfMetric['pricingStatus'] = 'free';
        if (n.hasMetered && !n.hasFree && !n.hasUnknown) pricingStatus = 'metered';
        else if (!n.hasMetered && n.hasUnknown && !n.hasFree) pricingStatus = 'unknown';
        else if (n.hasMetered || n.hasUnknown) pricingStatus = n.hasMetered ? 'mixed' : 'unknown';

        const costUsd = pricingStatus === 'unknown' ? null : roundUsd(n.meteredCost);
        return {
          nodeId: n.nodeId,
          nodeLabel: n.nodeLabel,
          kind: n.kind,
          runs: n.runs,
          errors: n.errors,
          avgLatencyMs: n.runs > 0 ? Math.round(n.latencySum / n.runs) : 0,
          inputTokens: n.inputTokens,
          outputTokens: n.outputTokens,
          cachedTokens: n.cachedTokens,
          reasoningTokens: n.reasoningTokens,
          totalTokens: n.totalTokens,
          costUsd,
          pricingStatus,
          toolCalls: n.toolCalls,
        };
      })
      .sort((a, b) => b.totalTokens - a.totalTokens || b.avgLatencyMs - a.avgLatencyMs);

    const triggerBreakdown = Array.from(triggerCounts.entries())
      .map(([source, count]) => ({
        source,
        count,
        sharePct: totalRuns > 0 ? Math.round((count / totalRuns) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.count - a.count);

    return {
      flowId: flow.id,
      flowName: flow.name,
      totalRuns,
      runs24h,
      completedRuns,
      errorRuns,
      stoppedRuns,
      successRatePct: totalRuns > 0 ? Math.round((completedRuns / totalRuns) * 1000) / 10 : 0,
      totalCostUsd,
      avgCostPerRunUsd,
      lastRunCostUsd,
      hasMeteredCost,
      hasFreeRuns,
      hasUnknownPricing,
      totalInputTokens,
      totalOutputTokens,
      totalCachedTokens,
      totalReasoningTokens,
      totalTokens,
      avgLatencyMs,
      p95LatencyMs,
      totalToolCalls,
      costByModel,
      nodePerformance,
      triggerBreakdown,
      dailySeries: Array.from(dailyBuckets.values()),
      recentRuns: runs.slice(0, 30),
    };
  }

  public getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  public setSetting(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  public listMcpConnections(includeSecrets = false): McpConnectionRecord[] {
    const rows = this.db.prepare('SELECT * FROM mcp_connections ORDER BY name ASC').all() as Array<{
      id: string;
      name: string;
      config_json: string;
      status: McpConnectionRecord['status'];
      tools_json: string;
      last_error: string | null;
      updated_at: string;
    }>;

    return rows.map((r) => {
      const cfg = JSON.parse(r.config_json) as McpBlockConfig;
      const safeCfg: McpBlockConfig = includeSecrets
        ? cfg
        : {
            ...cfg,
            env: cfg.env
              ? Object.fromEntries(Object.entries(cfg.env).map(([k, v]) => [k, maskSecret(v)]))
              : undefined,
            headers: cfg.headers
              ? Object.fromEntries(Object.entries(cfg.headers).map(([k, v]) => [k, maskSecret(v)]))
              : undefined,
          };
      return {
        id: r.id,
        name: r.name,
        config: safeCfg,
        status: r.status,
        tools: JSON.parse(r.tools_json) as string[],
        lastError: r.last_error ?? undefined,
        updatedAt: r.updated_at,
      };
    });
  }

  public getRawMcpConnection(id: string): McpConnectionRecord | null {
    const row = this.db.prepare('SELECT * FROM mcp_connections WHERE id = ?').get(id) as
      | {
          id: string;
          name: string;
          config_json: string;
          status: McpConnectionRecord['status'];
          tools_json: string;
          last_error: string | null;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      config: JSON.parse(row.config_json) as McpBlockConfig,
      status: row.status,
      tools: JSON.parse(row.tools_json) as string[],
      lastError: row.last_error ?? undefined,
      updatedAt: row.updated_at,
    };
  }

  public upsertMcpConnection(input: {
    id?: string;
    name: string;
    config: McpBlockConfig;
    status: McpConnectionRecord['status'];
    tools: string[];
    lastError?: string;
    preserveEnabledTools?: boolean;
  }): McpConnectionRecord {
    const existingByName = this.db
      .prepare('SELECT id, config_json FROM mcp_connections WHERE name = ?')
      .get(input.name) as { id: string; config_json: string } | undefined;
    const id = input.id || existingByName?.id || `mcp_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    const prevCfg = existingByName ? (JSON.parse(existingByName.config_json) as McpBlockConfig) : undefined;
    const preserveMasked = (
      nextMap: Record<string, string> | undefined,
      prevMap: Record<string, string> | undefined
    ): Record<string, string> | undefined => {
      if (!nextMap) return undefined;
      return Object.fromEntries(
        Object.entries(nextMap).map(([k, v]) => [k, v.includes('••••') && prevMap?.[k] ? prevMap[k] : v])
      );
    };

    const mergedConfig: McpBlockConfig = {
      ...input.config,
      enabledTools:
        input.config.enabledTools !== undefined
          ? input.config.enabledTools
          : input.preserveEnabledTools !== false
            ? prevCfg?.enabledTools
            : undefined,
      env: preserveMasked(input.config.env, prevCfg?.env),
      headers: preserveMasked(input.config.headers, prevCfg?.headers),
    };

    const enabledCount = mergedConfig.enabledTools ? mergedConfig.enabledTools.length : input.tools.length;
    const toolSummary =
      mergedConfig.enabledTools && input.tools.length > 0
        ? `${enabledCount}/${input.tools.length} tools`
        : `${input.tools.length} tools`;

    this.db
      .prepare(
        `INSERT INTO mcp_connections (id, name, config_json, status, tools_json, last_error, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           config_json = excluded.config_json,
           status = excluded.status,
           tools_json = excluded.tools_json,
           last_error = excluded.last_error,
           updated_at = excluded.updated_at`
      )
      .run(
        id,
        input.name,
        JSON.stringify(mergedConfig),
        input.status,
        JSON.stringify(input.tools),
        input.lastError ?? null,
        now
      );

    // Sync into the Studio block library so connected MCP servers are immediately draggable onto the canvas.
    const libId = `lib_${id}`;
    this.db
      .prepare(
        `INSERT INTO library_items (id, category, source, kind, shape, label, subtitle, short_code, glyph, config_json, created_at)
         VALUES (?, 'mcp', 'custom', 'mcp', 'circle', ?, ?, ?, 'mcp', ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           label = excluded.label,
           subtitle = excluded.subtitle,
           short_code = excluded.short_code,
           config_json = excluded.config_json`
      )
      .run(
        libId,
        input.name,
        `${mergedConfig.transport} · ${toolSummary}`,
        input.name.slice(0, 3).toUpperCase(),
        JSON.stringify({ mcpConfig: mergedConfig }),
        now
      );

    return this.listMcpConnections(false).find((m) => m.id === id)!;
  }

  /**
   * Persist an allowlist of enabled MCP tool names (`null` restores all discovered tools)
   * and refresh the synced Studio library block metadata.
   */
  public updateMcpEnabledTools(id: string, enabledTools: string[] | null): McpConnectionRecord | null {
    const raw = this.getRawMcpConnection(id);
    if (!raw) return null;
    const nextConfig: McpBlockConfig = { ...raw.config };
    if (enabledTools === null) {
      delete nextConfig.enabledTools;
    } else {
      nextConfig.enabledTools = Array.from(new Set(enabledTools));
    }
    return this.upsertMcpConnection({
      id: raw.id,
      name: raw.name,
      config: nextConfig,
      status: raw.status,
      tools: raw.tools,
      lastError: raw.lastError,
      preserveEnabledTools: false,
    });
  }

  /**
   * Resolve masked env/header credentials from saved MCP Connections and inherit connection-level
   * `enabledTools` only when the canvas node has not set an explicit per-node allowlist.
   */
  public resolveEffectiveMcpConfig(cfg: McpBlockConfig, label?: string): McpBlockConfig {
    if (cfg.transport === 'whatsapp') return cfg;
    const rawConns = this.listMcpConnections(true);
    const match = rawConns.find((c) => {
      if (cfg.transport === 'http' && c.config.url && cfg.url) return c.config.url === cfg.url;
      if (cfg.transport === 'stdio' && c.config.command && cfg.command) {
        return (
          c.config.command === cfg.command &&
          JSON.stringify(c.config.args ?? []) === JSON.stringify(cfg.args ?? [])
        );
      }
      return label ? c.name === label : false;
    });
    if (!match) return cfg;

    const unmaskMap = (
      current: Record<string, string> | undefined,
      saved: Record<string, string> | undefined
    ): Record<string, string> | undefined => {
      if (!current) return undefined;
      return Object.fromEntries(
        Object.entries(current).map(([k, v]) => [k, v.includes('••••') && saved?.[k] ? saved[k] : v])
      );
    };

    return {
      ...cfg,
      env: unmaskMap(cfg.env, match.config.env),
      headers: unmaskMap(cfg.headers, match.config.headers),
      enabledTools: cfg.enabledTools !== undefined ? cfg.enabledTools : match.config.enabledTools,
    };
  }

  public deleteMcpConnection(id: string): boolean {
    this.db.prepare('DELETE FROM library_items WHERE id = ?').run(`lib_${id}`);
    const res = this.db.prepare('DELETE FROM mcp_connections WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public listAppIntegrations(includeSecrets = false): AppIntegrationRecord[] {
    const defaults: Array<{ kind: AppIntegrationKind; name: string; config: Record<string, string> }> = [
      {
        kind: 'email',
        name: 'Email (SMTP / IMAP)',
        config: {
          host: '',
          port: '587',
          secure: 'false',
          user: '',
          from: '',
          imapHost: '',
          imapPort: '993',
          imapSecure: 'true',
          imapUser: '',
          pollIntervalSec: '30',
        },
      },
      { kind: 'whatsapp', name: 'WhatsApp', config: { mode: 'linked_device', phoneNumberId: '', verifyToken: '', defaultTo: '' } },
      { kind: 'teams', name: 'Microsoft Teams', config: { webhookUrl: '', verifyToken: '' } },
      { kind: 'slack', name: 'Slack', config: { mode: 'socket_mode', webhookUrl: '', defaultChannel: '' } },
    ];

    const existingRows = this.db.prepare('SELECT * FROM app_integrations').all() as Array<{
      id: string;
      kind: AppIntegrationKind;
      name: string;
      enabled: number;
      config_json: string;
      secret_json: string;
      status: AppIntegrationRecord['status'];
      last_tested_at: string | null;
      last_error: string | null;
      updated_at: string;
    }>;

    const byKind = new Map(existingRows.map((r) => [r.kind, r]));
    const now = new Date().toISOString();

    return defaults.map((def) => {
      const row = byKind.get(def.kind);
      if (!row) {
        return {
          id: `int_${def.kind}`,
          kind: def.kind,
          name: def.name,
          enabled: false,
          config: def.config,
          hasSecret: false,
          status: 'unconfigured',
          lastTestedAt: null,
          updatedAt: now,
        };
      }
      const cfg = { ...def.config, ...(JSON.parse(row.config_json) as Record<string, string>) };
      const sec = JSON.parse(row.secret_json || '{}') as Record<string, string>;
      const hasSecret = Object.values(sec).some((v) => v.trim().length > 0);
      return {
        id: row.id,
        kind: row.kind,
        name: row.name,
        enabled: row.enabled === 1,
        config: cfg,
        // Only expose raw secret map when the route explicitly authorizes Admin inspection.
        ...(includeSecrets ? { secrets: sec } : {}),
        hasSecret,
        status: row.status,
        lastTestedAt: row.last_tested_at,
        lastError: row.last_error ?? undefined,
        updatedAt: row.updated_at,
      };
    });
  }

  public getRawAppIntegration(kind: AppIntegrationKind): (AppIntegrationRecord & { secrets: Record<string, string> }) | null {
    const row = this.db.prepare('SELECT * FROM app_integrations WHERE kind = ?').get(kind) as
      | {
          id: string;
          kind: AppIntegrationKind;
          name: string;
          enabled: number;
          config_json: string;
          secret_json: string;
          status: AppIntegrationRecord['status'];
          last_tested_at: string | null;
          last_error: string | null;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    const secrets = JSON.parse(row.secret_json || '{}') as Record<string, string>;
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      enabled: row.enabled === 1,
      config: JSON.parse(row.config_json) as Record<string, string>,
      secrets,
      hasSecret: Object.values(secrets).some((v) => v.trim().length > 0),
      status: row.status,
      lastTestedAt: row.last_tested_at,
      lastError: row.last_error ?? undefined,
      updatedAt: row.updated_at,
    };
  }

  public upsertAppIntegration(input: {
    kind: AppIntegrationKind;
    name: string;
    enabled: boolean;
    config: Record<string, string>;
    secrets?: Record<string, string>;
    status?: AppIntegrationRecord['status'];
    lastTestedAt?: string | null;
    lastError?: string;
  }): AppIntegrationRecord {
    const existing = this.getRawAppIntegration(input.kind);
    const id = existing?.id || `int_${input.kind}`;
    const now = new Date().toISOString();

    const mergedSecrets: Record<string, string> = { ...(existing?.secrets ?? {}) };
    if (input.secrets) {
      for (const [k, v] of Object.entries(input.secrets)) {
        if (v !== undefined && !v.includes('••••')) {
          mergedSecrets[k] = v;
        }
      }
    }

    this.db
      .prepare(
        `INSERT INTO app_integrations (id, kind, name, enabled, config_json, secret_json, status, last_tested_at, last_error, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(kind) DO UPDATE SET
           name = excluded.name,
           enabled = excluded.enabled,
           config_json = excluded.config_json,
           secret_json = excluded.secret_json,
           status = excluded.status,
           last_tested_at = excluded.last_tested_at,
           last_error = excluded.last_error,
           updated_at = excluded.updated_at`
      )
      .run(
        id,
        input.kind,
        input.name,
        input.enabled ? 1 : 0,
        JSON.stringify(input.config),
        JSON.stringify(mergedSecrets),
        input.status ?? (existing?.status ?? 'unconfigured'),
        input.lastTestedAt !== undefined ? input.lastTestedAt : (existing?.lastTestedAt ?? null),
        input.lastError ?? null,
        now
      );

    return this.listAppIntegrations(false).find((i) => i.kind === input.kind)!;
  }

  /**
   * Persist a pending confirmation handshake for WhatsApp, Teams, or Slack.
   * Replaces any prior pending confirmation for the same sender + trigger node.
   */
  public savePendingConfirmation(input: Omit<PendingConfirmation, 'id' | 'createdAt'>): PendingConfirmation {
    const now = new Date().toISOString();
    const id = `pconf_${crypto.randomUUID().slice(0, 10)}`;
    this.db
      .prepare('DELETE FROM pending_confirmations WHERE channel = ? AND sender_key = ? AND trigger_node_id = ? AND flow_id = ?')
      .run(input.channel, input.senderKey, input.triggerNodeId, input.flowId);

    this.db
      .prepare(
        `INSERT INTO pending_confirmations
         (id, channel, sender_key, reply_target, flow_id, flow_name, trigger_node_id, original_message, input_payload_json, meta_json, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.channel,
        input.senderKey,
        input.replyTarget,
        input.flowId,
        input.flowName,
        input.triggerNodeId,
        input.originalMessage,
        JSON.stringify(input.inputPayload ?? {}),
        JSON.stringify(input.replyMeta ?? {}),
        input.expiresAt,
        now
      );

    return { ...input, id, createdAt: now };
  }

  /** Return active (non-expired) confirmations for a given sender on a chat channel. */
  public listActivePendingConfirmations(
    channel: PendingConfirmation['channel'],
    senderKey: string
  ): PendingConfirmation[] {
    const now = new Date().toISOString();
    this.db.prepare('DELETE FROM pending_confirmations WHERE expires_at <= ?').run(now);
    const rows = this.db
      .prepare('SELECT * FROM pending_confirmations WHERE channel = ? AND sender_key = ? ORDER BY created_at ASC')
      .all(channel, senderKey) as Array<{
      id: string;
      channel: PendingConfirmation['channel'];
      sender_key: string;
      reply_target: string;
      flow_id: string;
      flow_name: string;
      trigger_node_id: string;
      original_message: string;
      input_payload_json: string;
      meta_json: string;
      expires_at: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      senderKey: r.sender_key,
      replyTarget: r.reply_target,
      flowId: r.flow_id,
      flowName: r.flow_name,
      triggerNodeId: r.trigger_node_id,
      originalMessage: r.original_message,
      inputPayload: JSON.parse(r.input_payload_json || '{}'),
      replyMeta: JSON.parse(r.meta_json || '{}') as Record<string, string>,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
    }));
  }

  public deletePendingConfirmation(id: string): void {
    this.db.prepare('DELETE FROM pending_confirmations WHERE id = ?').run(id);
  }

  public clearPendingConfirmations(channel: PendingConfirmation['channel'], senderKey: string): void {
    this.db.prepare('DELETE FROM pending_confirmations WHERE channel = ? AND sender_key = ?').run(channel, senderKey);
  }

  public close(): void {
    this.db.close();
  }
}
