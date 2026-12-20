/** Maximum radial port connections permitted on a single canvas block. */
export const MAX_NODE_PORTS = 8;

export type FlowStatus = 'published' | 'draft';

export type NodeKind = 'trigger' | 'agent' | 'mcp' | 'skill' | 'rule' | 'prompt' | 'attachment' | 'output';

export type NodeShape = 'circle' | 'card' | 'square';

export type TriggerType = 'whatsapp' | 'teams' | 'slack' | 'email' | 'api' | 'schedule';

export type ChatMatchMode = 'any' | 'contains' | 'exact' | 'starts_with' | 'regex';

export type EmailRuleField = 'from' | 'to' | 'subject' | 'body' | 'any';

export type EmailRuleOperator =
  | 'contains'
  | 'not_contains'
  | 'equals'
  | 'starts_with'
  | 'ends_with'
  | 'regex';

/**
 * Flexible single predicate evaluated against inbound Email fields.
 */
export interface EmailTriggerRule {
  id: string;
  field: EmailRuleField;
  operator: EmailRuleOperator;
  value: string;
  caseSensitive?: boolean;
}

export type ProviderKind = 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'openrouter' | 'custom';

export type WorkspaceRole = 'admin' | 'editor' | 'readonly';

export type ExecutionMode = 'one_shot' | 'step' | 'from_block';

export type ExecutionStatus = 'idle' | 'running' | 'paused' | 'completed' | 'stopped' | 'error';

export type AssetMediaKind = 'image' | 'video' | 'audio' | 'file';

/**
 * Metadata reference to an uploaded input attachment or generated workflow output asset.
 * Kept lightweight (no inline binary blobs or raw media previews in workflow JSON).
 */
export interface FlowAsset {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: AssetMediaKind;
  localPath: string;
  createdAt: string;
}

export interface ConnectorAttachment {
  id: string;
  kind: 'mcp' | 'sub_agent' | 'skill' | 'rule' | 'prompt';
  label: string;
  shortCode?: string;
  content?: string;
}

export interface TriggerConfig {
  type: TriggerType;
  hookSlug?: string;
  requireApiKey?: boolean;
  scheduleMode?: 'once' | 'periodic';
  cron?: string;
  runAt?: string;
  enabled?: boolean;
  whatsappPhone?: string;
  whatsappVerifyToken?: string;
  /** Flexible message matching for WhatsApp, Teams, and Slack triggers. */
  messageMatchMode?: ChatMatchMode;
  messagePattern?: string;
  senderFilter?: string;
  /** Custom confirmation prompt sent back to chat channels before requiring YES. */
  confirmationPrompt?: string;
  /** Flexible rule evaluation mode for Email triggers (never requires confirmation). */
  emailRuleMatch?: 'all' | 'any';
  emailRules?: EmailTriggerRule[];
  /** Uploaded input files (images, videos, audio, documents) attached to this Input Trigger. */
  inputAttachments?: FlowAsset[];
}

export interface McpBlockConfig {
  transport: 'stdio' | 'http' | 'whatsapp';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  toolName?: string;
  toolArgsJson?: string;
  /** Tool names discovered live when testing this MCP/connector node on the canvas. */
  discoveredTools?: string[];
  /** Optional allowlist of tool names exposed to Agents; undefined means all discovered tools. */
  enabledTools?: string[];
  /** Configured target recipients for native WhatsApp multi-recipient broadcast/template connectors. */
  whatsappRecipients?: Array<{ name?: string; phone: string }>;
  /** Optional default message template or AI prompt hint for this WhatsApp connector. */
  whatsappTemplateHint?: string;
}

export type LocalAgentToolName = 'terminal_exec' | 'generate_image';

export interface FlowNode {
  id: string;
  kind: NodeKind;
  shape?: NodeShape;
  label: string;
  shortCode?: string;
  glyph: string;
  x: number;
  y: number;
  /** Optional provider ID from Account Settings. */
  providerId?: string;
  /** Optional node-level API key override. */
  apiKeyOverride?: string;
  modelOverride?: string;
  systemPrompt?: string;
  userPrompt?: string;
  preview?: string;
  fullText?: string;
  connectors?: ConnectorAttachment[];
  /** Built-in local OS/terminal tool names enabled on this agent (`undefined` = all enabled; `[]` = disabled). */
  localTools?: string[];
  /** Maximum LLM + tool-calling turns per invocation (default 8; prevents runaway loops). */
  maxTurns?: number;
  /** Sampling temperature for this Agent (`0.0` deterministic .. `2.0` creative; default `0.2`). */
  temperature?: number;
  /** Nucleus sampling cutoff (`0.05` .. `1.0`). */
  topP?: number;
  /** Maximum response tokens generated per LLM turn. */
  maxOutputTokens?: number;
  triggerConfig?: TriggerConfig;
  mcpConfig?: McpBlockConfig;
  /** Files/media attached directly to an Attachment (or Agent) block on the canvas. */
  attachments?: FlowAsset[];
  outputTarget?: 'log' | 'whatsapp' | 'email' | 'teams' | 'slack' | 'webhook';
  outputWebhookUrl?: string;
}

export type EdgeKind = 'forward' | 'feedback';

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  fromHandle?: string;
  toHandle?: string;
  fromPort?: number;
  toPort?: number;
  label?: string;
  color?: string;
  dashed?: boolean;
  /** Distinguish standard forward flow edges from conditional Agent->Agent feedback loop edges. */
  edgeKind?: EdgeKind;
  /** Maximum loop iterations allowed on a feedback edge before continuing downstream (default 3). */
  maxFeedbackLoops?: number;
}

export interface FlowRecord {
  id: string;
  name: string;
  description: string;
  category: string;
  status: FlowStatus;
  nodes: FlowNode[];
  edges: FlowEdge[];
  createdAt: string;
  updatedAt: string;
}

export interface FlowListItem {
  id: string;
  name: string;
  description: string;
  category: string;
  status: FlowStatus;
  nodeCount: number;
  triggerLabel: string;
  mcpSummary: string;
  avgLatencyMs: number | null;
  errorRatePct: number;
  runCount24h: number;
  updatedAt: string;
}

export interface LibraryItem {
  id: string;
  category: 'mcp' | 'agents' | 'skills' | 'rules' | 'prompts' | 'triggers';
  source: 'prebuilt' | 'custom';
  kind: NodeKind;
  shape?: NodeShape;
  label: string;
  subtitle: string;
  shortCode?: string;
  glyph: string;
  fullText?: string;
  systemPrompt?: string;
  /** Optional content format tag (e.g. Markdown .md skills). */
  format?: 'text' | 'markdown';
  /** Optional origin URL when a skill was imported from GitHub. */
  sourceUrl?: string;
  mcpConfig?: McpBlockConfig;
  triggerConfig?: TriggerConfig;
  createdAt: string;
}

export interface ProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  hasKey?: boolean;
  isDefault: boolean;
  createdAt: string;
}

export interface WorkspaceApiKey {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface WorkspaceUser {
  id: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  /** True once a password hash is set (never exposes the hash). */
  hasPassword?: boolean;
  createdAt: string;
}

export interface ExecutionStepTrace {
  nodeId: string;
  nodeLabel: string;
  kind: NodeKind;
  status: 'pending' | 'running' | 'completed' | 'error' | 'skipped';
  attempt?: number;
  latencyMs: number;
  tokensUsed: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  costUsd?: number | null;
  pricingStatus?: 'metered' | 'free' | 'unknown';
  model?: string;
  toolCalls?: number;
  /** Distinct tool names invoked during this step (for run-by-run tool optimization). */
  toolNames?: string[];
  /** Number of LLM HTTP round-trips made (multi-turn tool loops resend full schemas/history each turn). */
  turns?: number;
  /** Number of MCP tool JSON schemas bound to this agent step. */
  mcpToolCount?: number;
  inputPreview: string;
  outputPreview: string;
  error?: string;
  timestamp: string;
}

export interface ExecutionRun {
  id: string;
  flowId: string;
  flowName: string;
  mode: ExecutionMode;
  triggerSource: string;
  status: ExecutionStatus;
  startedAt: string;
  finishedAt: string | null;
  totalLatencyMs: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  totalCachedTokens?: number;
  totalReasoningTokens?: number;
  totalTokens?: number;
  totalCostUsd?: number | null;
  pricingStatus?: 'metered' | 'free' | 'unknown' | 'mixed';
  currentStepIndex: number;
  order: string[];
  steps: ExecutionStepTrace[];
  finalOutput: string;
  /** Downloadable or delivered output file assets created by this run. */
  outputAssets?: FlowAsset[];
  error?: string;
}

export interface FlowModelCostMetric {
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  tokens: number;
  costUsd: number | null;
  pricingStatus: 'metered' | 'free' | 'unknown';
  sharePct: number;
  tokenSharePct: number;
}

export interface FlowNodePerfMetric {
  nodeId: string;
  nodeLabel: string;
  kind: NodeKind;
  runs: number;
  errors: number;
  avgLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  costUsd: number | null;
  pricingStatus: 'metered' | 'free' | 'unknown' | 'mixed';
  toolCalls: number;
}

export interface FlowDailyPoint {
  date: string;
  runs: number;
  errors: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  tokens: number;
}

/**
 * Per-workflow production observability snapshot: per-run cost & pricing status,
 * granular token attribution (input/output/cached/reasoning/total), model & node attribution,
 * trigger share, and daily trend series.
 */
export interface FlowAnalytics {
  flowId: string;
  flowName: string;
  totalRuns: number;
  runs24h: number;
  completedRuns: number;
  errorRuns: number;
  stoppedRuns: number;
  successRatePct: number;
  totalCostUsd: number | null;
  avgCostPerRunUsd: number | null;
  lastRunCostUsd: number | null;
  hasMeteredCost: boolean;
  hasFreeRuns: boolean;
  hasUnknownPricing: boolean;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalReasoningTokens: number;
  totalTokens: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalToolCalls: number;
  costByModel: FlowModelCostMetric[];
  nodePerformance: FlowNodePerfMetric[];
  triggerBreakdown: Array<{ source: string; count: number; sharePct: number }>;
  dailySeries: FlowDailyPoint[];
  recentRuns: ExecutionRun[];
}

export interface McpConnectionRecord {
  id: string;
  name: string;
  config: McpBlockConfig;
  status: 'connected' | 'error' | 'disconnected';
  tools: string[];
  lastError?: string;
  updatedAt: string;
}

export type AppIntegrationKind = 'email' | 'whatsapp' | 'teams' | 'slack';

export interface AppIntegrationRecord {
  id: string;
  kind: AppIntegrationKind;
  name: string;
  enabled: boolean;
  config: Record<string, string>;
  /** Populated only for authorized Admin inspection so UI forms can pre-fill & reveal saved tokens. */
  secrets?: Record<string, string>;
  hasSecret: boolean;
  status: 'connected' | 'error' | 'unconfigured';
  lastTestedAt: string | null;
  lastError?: string;
  updatedAt: string;
}

/**
 * Pending user confirmation state persisted across WhatsApp, Teams, and Slack
 * before starting a triggered workflow run.
 */
export interface PendingConfirmation {
  id: string;
  channel: 'whatsapp' | 'teams' | 'slack';
  senderKey: string;
  replyTarget: string;
  flowId: string;
  flowName: string;
  triggerNodeId: string;
  originalMessage: string;
  inputPayload: unknown;
  replyMeta?: Record<string, string>;
  expiresAt: string;
  createdAt: string;
}

const CONTEXT_ATTACHMENT_KINDS = new Set<NodeKind>(['prompt', 'rule', 'skill', 'attachment']);

/**
 * Determine whether a directed path of forward (non-feedback) edges exists from `startId` to `targetId`.
 * Used to ensure cycles cannot enter forward ports and that Agent back-flow loops only attach
 * between Agents that already have a forward connection.
 */
export function hasForwardPath(edges: FlowEdge[], startId: string, targetId: string): boolean {
  if (startId === targetId) return false;
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.edgeKind === 'feedback') continue;
    const list = adj.get(e.from) ?? [];
    list.push(e.to);
    adj.set(e.from, list);
  }
  const queue = [startId];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr === targetId) return true;
    if (seen.has(curr)) continue;
    seen.add(curr);
    for (const nxt of adj.get(curr) ?? []) {
      queue.push(nxt);
    }
  }
  return false;
}

/**
 * Validate whether an extra Agent->Agent reverse back-flow connection is permitted.
 * Rules:
 * - Both endpoints must be Agent blocks (tools, skills, prompts, and triggers cannot receive rework loops).
 * - A forward connection/path (`toId -> fromId`) must already exist before establishing the reverse loop.
 * - Each Agent may initiate at most one back-flow loop and receive at most one incoming back-flow loop.
 */
export function validateFeedbackConnection(
  nodes: FlowNode[],
  edges: FlowEdge[],
  fromId: string,
  toId: string,
  existingEdgeId?: string
): { valid: boolean; reason?: string } {
  if (fromId === toId) {
    return { valid: false, reason: 'An Agent cannot connect Feedback to itself.' };
  }
  const src = nodes.find((n) => n.id === fromId);
  const dst = nodes.find((n) => n.id === toId);
  if (!src || !dst) {
    return { valid: false, reason: 'Feedback endpoints must exist in the workflow.' };
  }
  if (src.kind !== 'agent' || dst.kind !== 'agent') {
    return {
      valid: false,
      reason: 'Feedback connections are only allowed between two Agent blocks (not tools, skills, or triggers).',
    };
  }
  if (!hasForwardPath(edges, toId, fromId)) {
    return {
      valid: false,
      reason: `Connect a forward flow from '${dst.label}' to '${src.label}' first before adding Feedback.`,
    };
  }
  const duplicateFeedback = edges.some(
    (e) => e.edgeKind === 'feedback' && e.id !== existingEdgeId && e.from === fromId && e.to === toId
  );
  if (duplicateFeedback) {
    return {
      valid: false,
      reason: `Feedback from '${src.label}' to '${dst.label}' already exists.`,
    };
  }
  return { valid: true };
}

/**
 * Validate whether a directed edge between two block kinds is semantically allowed.
 *
 * @param sourceKind Kind of the source block.
 * @param targetKind Kind of the target block.
 * @returns Validation result with an optional human-readable reason.
 */
export function isValidEdgePair(
  sourceKind: NodeKind,
  targetKind: NodeKind,
  edgeKind?: EdgeKind
): { valid: boolean; reason?: string } {
  if (edgeKind === 'feedback') {
    if (sourceKind !== 'agent' || targetKind !== 'agent') {
      return {
        valid: false,
        reason: 'Feedback connections can only route between two Agent blocks.',
      };
    }
    return { valid: true };
  }
  if (sourceKind === 'output') {
    return { valid: false, reason: 'Output Trigger only has an input connector and cannot branch outward.' };
  }
  if (CONTEXT_ATTACHMENT_KINDS.has(targetKind)) {
    return {
      valid: false,
      reason: 'Prompts, Rules, Skills, and Attachments have one output dot and cannot accept incoming connections.',
    };
  }
  if (CONTEXT_ATTACHMENT_KINDS.has(sourceKind) && targetKind !== 'agent' && targetKind !== 'mcp') {
    return {
      valid: false,
      reason: 'Prompts, Rules, Skills, and Attachments can only attach to Agent or MCP blocks.',
    };
  }
  return { valid: true };
}

/**
 * Normalize handle-drag endpoints so dragging backwards (e.g. from Input `in` to Output `out`,
 * Agent `att_*` to `att_out`, or `fb_in` to `fb_out`) automatically flips into canonical
 * `source -> target` direction instead of producing inverted workflow edges.
 */
export function normalizeHandleConnection<
  T extends { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }
>(conn: T): T {
  const sH = conn.sourceHandle ?? '';
  const tH = conn.targetHandle ?? '';

  const isReversedForward = sH === 'in' && tH === 'out';
  const isReversedAttach = sH.startsWith('att_') && sH !== 'att_out' && tH === 'att_out';
  const isReversedFeedback = sH === 'fb_in' && tH === 'fb_out';

  if (isReversedForward || isReversedAttach || isReversedFeedback) {
    return {
      ...conn,
      source: conn.target,
      target: conn.source,
      sourceHandle: conn.targetHandle,
      targetHandle: conn.sourceHandle,
    };
  }
  return conn;
}

/**
 * Heal any stored edges whose endpoints were reversed by older handle drags (`in -> out`,
 * `att_* -> att_out`, or `fb_in -> fb_out`) so topological order and back-flow checks stay accurate.
 */
export function normalizeFlowEdges(edges: FlowEdge[]): FlowEdge[] {
  return edges.map((edge) => {
    const sH = edge.fromHandle ?? '';
    const tH = edge.toHandle ?? '';
    const isReversedForward = sH === 'in' && tH === 'out';
    const isReversedAttach = sH.startsWith('att_') && sH !== 'att_out' && tH === 'att_out';
    const isReversedFeedback = sH === 'fb_in' && tH === 'fb_out';
    if (!isReversedForward && !isReversedAttach && !isReversedFeedback) {
      return edge;
    }
    return {
      ...edge,
      from: edge.to,
      to: edge.from,
      fromHandle: edge.toHandle,
      toHandle: edge.fromHandle,
    };
  });
}

export interface EmailMatchSample {
  from: string;
  to: string;
  subject: string;
  body: string;
}

/**
 * Evaluate flexible user-defined Email trigger rules (`all` AND vs `any` OR) against an email payload.
 * Shared between server IMAP/webhook matching and Inspector dry-run rule testing.
 */
export function evaluateEmailRules(cfg: TriggerConfig | undefined, email: EmailMatchSample): boolean {
  if (!cfg) return false;
  const rules = (cfg.emailRules ?? []).filter((r) => (r.value ?? '').trim().length > 0);
  if (rules.length === 0) return true;

  const evalOne = (rule: EmailTriggerRule): boolean => {
    const rawNeedle = rule.value ?? '';
    if (!rawNeedle.trim()) return true;
    const rawHay =
      rule.field === 'from'
        ? email.from
        : rule.field === 'to'
          ? email.to
          : rule.field === 'subject'
            ? email.subject
            : rule.field === 'body'
              ? email.body
              : `${email.from}\n${email.to}\n${email.subject}\n${email.body}`;
    const hay = rule.caseSensitive ? rawHay : rawHay.toLowerCase();
    const needle = rule.caseSensitive ? rawNeedle : rawNeedle.toLowerCase();

    switch (rule.operator) {
      case 'not_contains':
        return !hay.includes(needle);
      case 'equals':
        return hay.trim() === needle.trim();
      case 'starts_with':
        return hay.trim().startsWith(needle.trim());
      case 'ends_with':
        return hay.trim().endsWith(needle.trim());
      case 'regex':
        try {
          return new RegExp(rawNeedle, rule.caseSensitive ? '' : 'i').test(rawHay);
        } catch {
          return false;
        }
      case 'contains':
      default:
        return hay.includes(needle);
    }
  };

  return cfg.emailRuleMatch === 'any' ? rules.some(evalOne) : rules.every(evalOne);
}

/**
 * Validate trigger rules before explicit confirmation/saving in Studio so empty patterns,
 * invalid regular expressions, or unconfigured channel listeners are caught immediately.
 */
export function validateTriggerRules(cfg: TriggerConfig | undefined): {
  valid: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!cfg) {
    return { valid: false, errors: ['Trigger configuration is missing.'], warnings };
  }

  if (cfg.type === 'email') {
    const rules = cfg.emailRules ?? [];
    let activeRuleCount = 0;
    rules.forEach((rule, idx) => {
      const val = (rule.value ?? '').trim();
      const isOptionalPrimary = rule.id === 'er_primary_from' || rule.id === 'er_primary_subject';
      if (val) activeRuleCount += 1;
      if (rule.field === 'to' && val) {
        warnings.push(
          `Rule #${idx + 1} checks the incoming "To" header — emails you send out from Sent Mail are not polled. Switch to "From" or "Subject" unless matching a forwarding alias.`
        );
      }
      if (!val) {
        if (!isOptionalPrimary) {
          errors.push(`Filter #${idx + 1} (${rule.field}) has an empty value.`);
        }
        return;
      }
      if (rule.operator === 'regex') {
        try {
          new RegExp(val, rule.caseSensitive ? '' : 'i');
        } catch (err) {
          errors.push(`Rule #${idx + 1} has invalid regex: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    });
    if (activeRuleCount === 0) {
      warnings.push('No active filter values set — every incoming email in INBOX will trigger this flow.');
    }
    if (cfg.enabled === false) {
      warnings.push('Email listener toggle is currently OFF on this block.');
    }
  } else if (cfg.type === 'whatsapp' || cfg.type === 'slack' || cfg.type === 'teams') {
    const mode = cfg.messageMatchMode ?? 'contains';
    const pattern = (cfg.messagePattern ?? '').trim();
    if (mode !== 'any' && !pattern) {
      errors.push(`Enter a trigger message pattern for "${mode}" mode (or switch mode to "Any message").`);
    }
    if (mode === 'regex' && pattern) {
      try {
        new RegExp(pattern, 'i');
      } catch (err) {
        errors.push(`Invalid message regex: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (cfg.enabled === false) {
      warnings.push(`Listener toggle for ${cfg.type} is currently OFF.`);
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}
