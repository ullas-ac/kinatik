import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodemailer from 'nodemailer';
import {
  ExecutionMode,
  ExecutionRun,
  ExecutionStepTrace,
  FlowAsset,
  FlowEdge,
  FlowNode,
  FlowRecord,
  McpBlockConfig,
} from '../shared/types.js';
import { estimateModelCostUsd, PricingStatus, rollupRunTelemetry } from '../shared/pricing.js';
import { copyDiskFileAsAsset } from './assets.js';
import { KinatikStore, validateFlowGraph } from './db.js';
import { resolveSmtpAuthConfig } from './emailOAuth.js';
import { createLocalToolbox, createWhatsAppConnectorToolbox } from './localTools.js';
import { executeMcpBlock, McpToolbox, openMcpToolbox } from './mcpClient.js';
import { buildTeamsWebhookPayload } from './messaging.js';
import { invokeLlm } from './providers.js';

interface FeedbackDirective {
  fromLabel: string;
  instructions: string;
  round: number;
}

interface ActiveExecution {
  run: ExecutionRun;
  flow: FlowRecord;
  controller: AbortController;
  nodeOutputs: Map<string, string>;
  /** Tracks how many rework loops each feedback edge has triggered during this run. */
  feedbackCounts: Map<string, number>;
  /** Pending rework instructions keyed by target Agent ID for the next feedback pass. */
  feedbackDirectives: Map<string, FeedbackDirective>;
  /** Maps topological `order[i]` to the active `run.steps[traceIdx]` slot (updates cleanly across feedback rounds). */
  stepTraceIdxByOrderIdx: number[];
  dryRun: boolean;
  initialInput: string;
  replyContext?: {
    whatsappJid?: string;
    slackChannel?: string;
    slackThreadTs?: string;
    teamsReplyUrl?: string;
  };
}

/**
 * Compute topological execution order for a flow, optionally starting from a specific node.
 *
 * Passive context nodes (`prompt`, `rule`, `skill`) feeding an agent are included before
 * downstream consumers when starting from the full graph; when starting from a specific
 * block, only that block and its downstream subgraph are scheduled.
 *
 * @param nodes Flow nodes.
 * @param edges Flow edges.
 * @param startNodeId Optional block ID to start execution from.
 * @returns Ordered list of node IDs to execute.
 */
export function computeExecutionOrder(
  nodes: FlowNode[],
  edges: FlowEdge[],
  startNodeId?: string
): string[] {
  validateFlowGraph(nodes, edges);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  const forwardEdges = edges.filter((e) => e.edgeKind !== 'feedback');
  for (const n of nodes) {
    adj.set(n.id, []);
    inDegree.set(n.id, 0);
  }
  for (const e of forwardEdges) {
    adj.get(e.from)!.push(e.to);
  }

  let includedIds: Set<string>;
  if (startNodeId) {
    if (!byId.has(startNodeId)) {
      throw new Error(`Start block '${startNodeId}' does not exist in flow.`);
    }
    includedIds = new Set<string>();
    const queue = [startNodeId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (includedIds.has(curr)) continue;
      includedIds.add(curr);
      for (const next of adj.get(curr) ?? []) {
        queue.push(next);
      }
    }
  } else {
    includedIds = new Set(nodes.map((n) => n.id));
  }

  for (const e of forwardEdges) {
    if (includedIds.has(e.from) && includedIds.has(e.to)) {
      inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
    }
  }

  const ready: string[] = [];
  for (const id of includedIds) {
    if ((inDegree.get(id) ?? 0) === 0) {
      ready.push(id);
    }
  }

  // Deterministic tie-breaking: triggers/context first, then left-to-right canvas position.
  const nodePriority = (id: string): [number, number, number] => {
    const node = byId.get(id)!;
    const rank =
      node.kind === 'trigger'
        ? 0
        : node.kind === 'prompt' || node.kind === 'rule' || node.kind === 'skill' || node.kind === 'attachment'
          ? 1
          : 2;
    return [rank, node.x, node.y];
  };
  const sortReady = () =>
    ready.sort((a, b) => {
      const priorityA = nodePriority(a);
      const priorityB = nodePriority(b);
      return priorityA[0] - priorityB[0] || priorityA[1] - priorityB[1] || priorityA[2] - priorityB[2];
    });

  sortReady();
  const order: string[] = [];
  while (ready.length > 0) {
    const curr = ready.shift()!;
    order.push(curr);
    for (const next of adj.get(curr) ?? []) {
      if (!includedIds.has(next)) continue;
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        ready.push(next);
        sortReady();
      }
    }
  }

  if (order.length !== includedIds.size) {
    throw new Error('Cycle detected in workflow graph; remove cyclic edges before running.');
  }

  return order;
}

export interface StartRunOptions {
  flow: FlowRecord;
  mode: ExecutionMode;
  triggerSource?: string;
  startNodeId?: string;
  inputPayload?: unknown;
  replyContext?: {
    whatsappJid?: string;
    slackChannel?: string;
    slackThreadTs?: string;
    teamsReplyUrl?: string;
  };
  dryRun?: boolean;
}

/**
 * Stateful execution coordinator supporting One-Shot, Step-by-Step, Run-from-Block, and Stop.
 */
export class WorkflowExecutor extends EventEmitter {
  private readonly active = new Map<string, ActiveExecution>();
  private whatsappSender: ((target: string, text: string) => Promise<void>) | null = null;
  private whatsappAssetSender: ((target: string, asset: FlowAsset, caption?: string) => Promise<void>) | null = null;
  private whatsappDefaultPhone: (() => string | null) | null = null;
  private slackSender: ((channel: string | undefined, text: string, threadTs?: string) => Promise<void>) | null = null;
  private teamsSender: ((text: string, replyUrl?: string) => Promise<void>) | null = null;

  constructor(private readonly store: KinatikStore) {
    super();
  }

  public setWhatsAppSender(sender: (target: string, text: string) => Promise<void>): void {
    this.whatsappSender = sender;
  }

  public setWhatsAppAssetSender(
    sender: (target: string, asset: FlowAsset, caption?: string) => Promise<void>
  ): void {
    this.whatsappAssetSender = sender;
  }

  public setWhatsAppDefaultPhone(resolver: () => string | null): void {
    this.whatsappDefaultPhone = resolver;
  }

  /**
   * Deliver a WhatsApp text message via either Meta Cloud API or the active Baileys Linked Device session.
   */
  private async sendWhatsAppText(target: string, text: string, signal?: AbortSignal): Promise<void> {
    const waInt = this.store.getRawAppIntegration('whatsapp');
    if (waInt?.config.mode === 'cloud_api') {
      if (!waInt.config.phoneNumberId || !waInt.secrets.accessToken) {
        throw new Error('WhatsApp Cloud API credentials are incomplete in Connections -> Channels & Apps.');
      }
      const resp = await fetch(`https://graph.facebook.com/v20.0/${waInt.config.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${waInt.secrets.accessToken}`,
        },
        signal,
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: target,
          type: 'text',
          text: { body: text },
        }),
      });
      if (!resp.ok) {
        throw new Error(`WhatsApp Cloud API returned HTTP ${resp.status}`);
      }
      return;
    }
    if (!this.whatsappSender) {
      throw new Error('WhatsApp linked device is not connected. Pair via Connections -> Channels & Apps first.');
    }
    await this.whatsappSender(target, text);
  }

  public setSlackSender(sender: (channel: string | undefined, text: string, threadTs?: string) => Promise<void>): void {
    this.slackSender = sender;
  }

  public setTeamsSender(sender: (text: string, replyUrl?: string) => Promise<void>): void {
    this.teamsSender = sender;
  }

  public getRun(runId: string): ExecutionRun | null {
    const live = this.active.get(runId);
    if (live) return live.run;
    const recent = this.store.listExecutionRuns(undefined, 100);
    return recent.find((r) => r.id === runId) ?? null;
  }

  public startRun(opts: StartRunOptions): ExecutionRun {
    const order = computeExecutionOrder(opts.flow.nodes, opts.flow.edges, opts.startNodeId);
    const byId = new Map(opts.flow.nodes.map((n) => [n.id, n]));
    const now = new Date().toISOString();

    const steps: ExecutionStepTrace[] = order.map((nodeId) => {
      const node = byId.get(nodeId)!;
      return {
        nodeId,
        nodeLabel: node.label,
        kind: node.kind,
        status: 'pending',
        latencyMs: 0,
        tokensUsed: 0,
        inputPreview: '',
        outputPreview: '',
        timestamp: now,
      };
    });

    const initialInput =
      typeof opts.inputPayload === 'string'
        ? opts.inputPayload
        : opts.inputPayload != null
          ? JSON.stringify(opts.inputPayload)
          : '';

    const run: ExecutionRun = {
      id: `run_${crypto.randomUUID().slice(0, 10)}`,
      flowId: opts.flow.id,
      flowName: opts.flow.name,
      mode: opts.mode,
      triggerSource: opts.triggerSource ?? 'Manual',
      status: opts.mode === 'step' ? 'paused' : 'running',
      startedAt: now,
      finishedAt: null,
      totalLatencyMs: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCachedTokens: 0,
      totalReasoningTokens: 0,
      totalTokens: 0,
      totalCostUsd: 0,
      pricingStatus: 'free',
      currentStepIndex: opts.mode === 'step' ? 0 : -1,
      order,
      steps,
      finalOutput: '',
      outputAssets: [],
    };

    const ctx: ActiveExecution = {
      run,
      flow: opts.flow,
      controller: new AbortController(),
      nodeOutputs: new Map<string, string>(),
      feedbackCounts: new Map<string, number>(),
      feedbackDirectives: new Map<string, FeedbackDirective>(),
      stepTraceIdxByOrderIdx: order.map((_, idx) => idx),
      dryRun: Boolean(opts.dryRun),
      initialInput,
      replyContext: opts.replyContext,
    };

    this.active.set(run.id, ctx);
    this.persistAndEmit(run);

    if (opts.mode === 'step') {
      // Execute the first block immediately on Step start so the user sees immediate progress.
      void this.advanceStep(run.id);
    } else {
      void this.runAllRemaining(ctx);
    }

    return run;
  }

  public async advanceStep(runId: string): Promise<ExecutionRun> {
    const ctx = this.active.get(runId);
    if (!ctx) {
      throw new Error(`Execution '${runId}' is not active.`);
    }
    if (ctx.controller.signal.aborted || ctx.run.status === 'stopped') {
      return ctx.run;
    }

    const idx = ctx.run.currentStepIndex;
    if (idx < 0 || idx >= ctx.run.order.length) {
      return ctx.run;
    }

    ctx.run.status = 'running';
    this.persistAndEmit(ctx.run);

    const result = await this.executeSingleNode(ctx, idx);

    if (ctx.controller.signal.aborted) {
      this.finalizeRun(ctx, 'stopped');
      return ctx.run;
    }
    if (!result.ok) {
      return ctx.run;
    }

    const nextIdx = result.jumpToOrderIdx ?? idx + 1;
    if (nextIdx >= ctx.run.order.length) {
      this.finalizeRun(ctx, 'completed');
    } else {
      ctx.run.currentStepIndex = nextIdx;
      ctx.run.status = 'paused';
      this.persistAndEmit(ctx.run);
    }
    return ctx.run;
  }

  public stopRun(runId: string): ExecutionRun | null {
    const ctx = this.active.get(runId);
    if (ctx) {
      ctx.controller.abort();
      this.finalizeRun(ctx, 'stopped');
      return ctx.run;
    }

    // Handle orphaned running/paused runs persisted in SQLite across daemon restarts cleanly.
    const existing = this.getRun(runId);
    if (!existing) return null;
    if (existing.status === 'running' || existing.status === 'paused') {
      existing.status = 'stopped';
      existing.finishedAt = new Date().toISOString();
      for (const s of existing.steps) {
        if (s.status === 'pending' || s.status === 'running') {
          s.status = 'skipped';
        }
      }
      this.persistAndEmit(existing);
    }
    return existing;
  }

  /**
   * Stop every live execution and any lingering orphaned SQLite runs for a given workflow.
   */
  public stopAllForFlow(flowId: string): { stoppedCount: number; latestRun: ExecutionRun | null } {
    let stoppedCount = 0;
    for (const [id, ctx] of this.active.entries()) {
      if (ctx.flow.id === flowId) {
        this.stopRun(id);
        stoppedCount += 1;
      }
    }
    stoppedCount += this.store.markOrphanedRunsStopped(flowId);
    const latestRun = this.store.listExecutionRuns(flowId, 1)[0] ?? null;
    if (latestRun && stoppedCount > 0) {
      this.emit('run_update', structuredClone(latestRun));
    }
    return { stoppedCount, latestRun };
  }

  /** Wait until a non-step run finishes (primarily useful for Local API hooks and tests). */
  public waitForCompletion(runId: string, timeoutMs = 30000): Promise<ExecutionRun> {
    const existing = this.getRun(runId);
    if (existing && (existing.status === 'completed' || existing.status === 'error' || existing.status === 'stopped')) {
      return Promise.resolve(existing);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off('run_update', onUpdate);
        reject(new Error(`Timed out waiting for run '${runId}'.`));
      }, timeoutMs);

      const onUpdate = (run: ExecutionRun) => {
        if (run.id !== runId) return;
        if (run.status === 'completed' || run.status === 'error' || run.status === 'stopped') {
          clearTimeout(timer);
          this.off('run_update', onUpdate);
          resolve(run);
        }
      };
      this.on('run_update', onUpdate);
    });
  }

  private async runAllRemaining(ctx: ActiveExecution): Promise<void> {
    let stepIndex = 0;
    while (stepIndex < ctx.run.order.length) {
      if (ctx.controller.signal.aborted) {
        this.finalizeRun(ctx, 'stopped');
        return;
      }
      ctx.run.currentStepIndex = stepIndex;
      const result = await this.executeSingleNode(ctx, stepIndex);
      if (!result.ok) {
        return;
      }
      if (ctx.controller.signal.aborted) {
        this.finalizeRun(ctx, 'stopped');
        return;
      }
      stepIndex = result.jumpToOrderIdx ?? stepIndex + 1;
    }
    this.finalizeRun(ctx, 'completed');
  }

  /**
   * Append pending step trace slots for `[startOrderIdx .. endOrderIdx]` so a feedback loop
   * re-executes the target and verifier cleanly while preserving prior rounds' telemetry.
   */
  private enqueueFeedbackRoundTraces(
    ctx: ActiveExecution,
    startOrderIdx: number,
    endOrderIdx: number
  ): void {
    const now = new Date().toISOString();
    for (let k = startOrderIdx; k <= endOrderIdx; k += 1) {
      const nodeId = ctx.run.order[k];
      const node = ctx.flow.nodes.find((n) => n.id === nodeId);
      const prevStep = ctx.run.steps[ctx.stepTraceIdxByOrderIdx[k]];
      if (!node) continue;
      const nextAttempt = (prevStep?.attempt ?? 1) + 1;
      const nextIdx = ctx.run.steps.length;
      ctx.run.steps.push({
        nodeId,
        nodeLabel: `${node.label} (Fix #${nextAttempt - 1})`,
        kind: node.kind,
        status: 'pending',
        attempt: nextAttempt,
        latencyMs: 0,
        tokensUsed: 0,
        inputPreview: '',
        outputPreview: '',
        timestamp: now,
      });
      ctx.stepTraceIdxByOrderIdx[k] = nextIdx;
    }
    this.persistAndEmit(ctx.run);
  }

  private async executeSingleNode(
    ctx: ActiveExecution,
    orderIdx: number
  ): Promise<{ ok: boolean; jumpToOrderIdx?: number }> {
    if (ctx.controller.signal.aborted || ctx.run.status === 'stopped') {
      return { ok: false };
    }
    const nodeId = ctx.run.order[orderIdx];
    const node = ctx.flow.nodes.find((n) => n.id === nodeId);
    const traceIdx = ctx.stepTraceIdxByOrderIdx[orderIdx] ?? orderIdx;
    const step = ctx.run.steps[traceIdx];
    if (!node || !step) return { ok: true };

    step.status = 'running';
    step.timestamp = new Date().toISOString();
    this.persistAndEmit(ctx.run);

    const start = Date.now();
    // Only forward edges feed inputs normally; feedback edges deliver structured rework directives explicitly.
    const incomingEdges = ctx.flow.edges.filter((e) => e.to === nodeId && e.edgeKind !== 'feedback');
    const incomingNodes = incomingEdges
      .map((e) => ctx.flow.nodes.find((n) => n.id === e.from))
      .filter((n): n is FlowNode => Boolean(n));

    const upstreamParts = incomingEdges.map((e) => ctx.nodeOutputs.get(e.from) ?? '').filter(Boolean);
    const combinedInput = upstreamParts.join('\n\n') || ctx.initialInput || `Execute ${node.label}`;
    step.inputPreview = combinedInput.slice(0, 260);

    try {
      let outputText = '';
      let tokensUsed = 0;
      let inputTokens = 0;
      let outputTokens = 0;
      let cachedTokens = 0;
      let reasoningTokens = 0;
      let stepCostUsd: number | null | undefined = undefined;
      let stepPricingStatus: PricingStatus | undefined = undefined;
      let stepModel: string | undefined = undefined;
      let jumpToOrderIdx: number | undefined = undefined;
      let stepToolCalls = 0;
      let stepToolNames: string[] = [];
      let stepTurns = 0;
      let stepMcpToolCount = 0;

      if (node.kind === 'trigger') {
        const baseText =
          ctx.initialInput ||
          `Triggered via ${node.triggerConfig?.type ?? 'manual'} (${node.label})`;
        const attachments = node.triggerConfig?.inputAttachments ?? [];
        if (attachments.length > 0) {
          const lines = attachments.map(
            (a) => `- ${a.name} (${a.kind}, ${a.mimeType}, ${a.sizeBytes} bytes) -> path: ${a.localPath}`
          );
          outputText = `${baseText}\n\nATTACHED INPUT FILES:\n${lines.join('\n')}`;
        } else {
          outputText = baseText;
        }
      } else if (node.kind === 'prompt' || node.kind === 'rule' || node.kind === 'skill') {
        outputText = node.fullText || node.preview || node.label;
      } else if (node.kind === 'attachment') {
        const files = node.attachments ?? [];
        outputText =
          files.length > 0
            ? files.map((f) => `${f.name} (${f.kind}, ${f.sizeBytes} bytes)`).join(', ')
            : `${node.label} (no files attached)`;
      } else if (node.kind === 'mcp') {
        if (node.mcpConfig?.transport === 'whatsapp') {
          const recs = node.mcpConfig.whatsappRecipients ?? [];
          outputText = `WhatsApp Connector ready (${recs.length} configured recipient${recs.length === 1 ? '' : 's'})`;
        } else {
          const res = await executeMcpBlock(node.mcpConfig, combinedInput, ctx.dryRun);
          outputText = res.output;
        }
      } else if (node.kind === 'agent') {
        const resolvedProvider =
          (node.providerId ? this.store.getRawProvider(node.providerId) : null) ??
          this.store.getDefaultRawProvider();
        if (!resolvedProvider && !ctx.dryRun) {
          throw new Error('No AI model configured. Add and test one in Account -> AI Models.');
        }
        const provider = resolvedProvider ?? {
          id: 'dry_run_default',
          name: 'Dry-Run',
          kind: 'custom' as const,
          baseUrl: '',
          model: node.modelOverride || 'dry-run',
          apiKey: '',
          isDefault: false,
          createdAt: '',
        };

        // Gather context from attached connectors and incoming prompt/rule/skill blocks.
        const contextDirectives: string[] = [];
        const attachedTasks: string[] = [];
        const mcpConfigs: McpBlockConfig[] = [];
        const seenMcpJson = new Set<string>();
        const pushMcp = (cfg?: McpBlockConfig) => {
          if (!cfg) return;
          const sig = JSON.stringify(cfg);
          if (!seenMcpJson.has(sig)) {
            seenMcpJson.add(sig);
            mcpConfigs.push(cfg);
          }
        };

        const savedMcpList = this.store.listMcpConnections(false);
        const savedLibItems = this.store.listLibraryItems('mcp');

        for (const inc of incomingNodes) {
          if (inc.kind === 'prompt') {
            const txt = inc.fullText || inc.preview || '';
            if (txt) attachedTasks.push(txt);
          } else if (inc.kind === 'rule' || inc.kind === 'skill') {
            contextDirectives.push(`[${inc.kind.toUpperCase()}: ${inc.label}] ${inc.fullText || inc.preview || ''}`);
          } else if (inc.kind === 'mcp' && inc.mcpConfig) {
            pushMcp(this.store.resolveEffectiveMcpConfig(inc.mcpConfig, inc.label));
          }
        }

        for (const conn of node.connectors ?? []) {
          if (conn.kind === 'mcp') {
            const matchedConn = savedMcpList.find((m) => m.name === conn.label);
            if (matchedConn) {
              const rawConn = this.store.getRawMcpConnection(matchedConn.id);
              if (rawConn?.config) pushMcp(rawConn.config);
            } else {
              const matchedLib = savedLibItems.find((l) => l.id === conn.id || l.label === conn.label);
              if (matchedLib?.mcpConfig) {
                pushMcp(this.store.resolveEffectiveMcpConfig(matchedLib.mcpConfig, conn.label));
              }
            }
          }
          if (conn.content) {
            contextDirectives.push(`[ATTACHED ${conn.kind.toUpperCase()}: ${conn.label}] ${conn.content}`);
          }
        }

        // Gather non-attachment upstream data (trigger payload or previous agent output).
        const dataSourceNodes = incomingNodes.filter(
          (inc) =>
            inc.kind !== 'prompt' &&
            inc.kind !== 'rule' &&
            inc.kind !== 'skill' &&
            inc.kind !== 'attachment' &&
            inc.kind !== 'mcp'
        );
        const dataInputs = dataSourceNodes
          .map((inc) => ({ label: inc.label, output: ctx.nodeOutputs.get(inc.id) ?? '' }))
          .filter((entry) => entry.output.length > 0);
        // Preserve per-branch attribution when multiple upstream Agents fan into a single Agent.
        let upstreamData =
          dataInputs.length > 1
            ? dataInputs.map((entry) => `[FROM ${entry.label.toUpperCase()}]:\n${entry.output}`).join('\n\n')
            : dataInputs[0]?.output || ctx.initialInput || '';

        // Collect all files attached via wired Attachment blocks, directly on this Agent, or fallback Trigger attachments.
        const ranTriggerIds = new Set(
          ctx.flow.nodes.filter((n) => n.kind === 'trigger' && ctx.nodeOutputs.has(n.id)).map((n) => n.id)
        );
        const collectedAssets: FlowAsset[] = [
          ...incomingNodes
            .filter((inc) => inc.kind === 'attachment')
            .flatMap((inc) => inc.attachments ?? []),
          ...(node.attachments ?? []),
          ...ctx.flow.nodes
            .filter((n) => n.kind === 'trigger' && !ranTriggerIds.has(n.id))
            .flatMap((n) => n.triggerConfig?.inputAttachments ?? []),
        ];
        const uniqueAssets = Array.from(new Map(collectedAssets.map((a) => [a.id, a])).values());
        if (uniqueAssets.length > 0 && !upstreamData.includes('ATTACHED INPUT FILES:')) {
          const lines = uniqueAssets.map(
            (a) => `- ${a.name} (${a.kind}, ${a.mimeType}, ${a.sizeBytes} bytes) -> path: ${a.localPath}`
          );
          upstreamData = [
            upstreamData,
            `ATTACHED INPUT FILES (use terminal_exec or connected tools to read/process these local file paths when needed):\n${lines.join('\n')}`,
          ]
            .filter(Boolean)
            .join('\n\n');
        }

        const legacyStubPrompt =
          'Classify the inbound request, extract key entities, and propose the best next action concisely.';
        const basePersona =
          node.systemPrompt && node.systemPrompt.trim() !== legacyStubPrompt
            ? node.systemPrompt.trim()
            : `You are ${node.label}, an autonomous execution agent.`;

        const homeDir = os.homedir();
        const desktopDir = path.join(homeDir, 'Desktop');
        const waConnectorConfigs = mcpConfigs.filter((c) => c.transport === 'whatsapp');
        const externalMcpConfigs = mcpConfigs.filter((c) => c.transport !== 'whatsapp');

        let toolbox: McpToolbox | null = null;
        if (!ctx.dryRun && externalMcpConfigs.length > 0) {
          toolbox = await openMcpToolbox(externalMcpConfigs, ctx.controller.signal);
          if (ctx.controller.signal.aborted) {
            await toolbox.close();
            this.finalizeRun(ctx, 'stopped');
            return { ok: false };
          }
        }

        const waRecipients = waConnectorConfigs.flatMap((c) => c.whatsappRecipients ?? []);
        const waTemplateHint = waConnectorConfigs
          .map((c) => c.whatsappTemplateHint?.trim())
          .filter(Boolean)
          .join('\n');
        const waEnabledSets = waConnectorConfigs
          .map((c) => c.enabledTools)
          .filter((list): list is string[] => list !== undefined);
        const waMergedEnabled =
          waEnabledSets.length > 0 ? Array.from(new Set(waEnabledSets.flat())) : undefined;

        if (waConnectorConfigs.length > 0) {
          const recipientSummary =
            waRecipients.length > 0
              ? waRecipients.map((r) => `${r.name ? `${r.name} (` : ''}${r.phone}${r.name ? ')' : ''}`).join(', ')
              : 'No pre-saved list (supply recipients argument dynamically if needed)';
          contextDirectives.push(
            `[WHATSAPP CONNECTOR] Recipients: ${recipientSummary}${
              waTemplateHint ? `\nTemplate Guidance: ${waTemplateHint}` : ''
            }\nUse whatsapp_send_template_bulk to draft a customized {{name}} template and send across multiple contacts.`
          );
        }

        const waToolbox =
          !ctx.dryRun && waConnectorConfigs.length > 0
            ? createWhatsAppConnectorToolbox({
                recipients: waRecipients,
                templateHint: waTemplateHint || undefined,
                enabledTools: waMergedEnabled,
                sendMessage: (to, text) => this.sendWhatsAppText(to, text, ctx.controller.signal),
                signal: ctx.controller.signal,
              })
            : null;

        const mcpToolNameSet = new Set([
          ...(toolbox?.tools ?? []).map((t) => t.name),
          ...(waToolbox?.tools ?? []).map((t) => t.name),
        ]);
        const localToolbox = !ctx.dryRun
          ? createLocalToolbox({
              enabledList: node.localTools,
              existingMcpToolNames: mcpToolNameSet,
              imageContext: {
                provider,
                apiKeyOverride: node.apiKeyOverride,
                modelOverride: node.modelOverride,
                dryRun: ctx.dryRun,
                onAssetSaved: (asset) => {
                  this.store.saveAsset(asset);
                  const existing = ctx.run.outputAssets ?? [];
                  if (!existing.some((a) => a.id === asset.id || a.localPath === asset.localPath)) {
                    ctx.run.outputAssets = [...existing, asset];
                    this.persistAndEmit(ctx.run);
                  }
                },
              },
              signal: ctx.controller.signal,
            })
          : null;
        const combinedTools = [
          ...(toolbox?.tools ?? []),
          ...(waToolbox?.tools ?? []),
          ...(localToolbox?.tools ?? []),
        ];

        try {
          const outgoingFeedbackEdges = ctx.flow.edges.filter(
            (e) => e.from === nodeId && e.edgeKind === 'feedback'
          );
          const feedbackGuidance =
            outgoingFeedbackEdges.length > 0
              ? (() => {
                  const targets = outgoingFeedbackEdges
                    .map((fb) => {
                      const tgt = ctx.flow.nodes.find((n) => n.id === fb.to);
                      const used = ctx.feedbackCounts.get(fb.id) ?? 0;
                      const max = Math.max(1, fb.maxFeedbackLoops ?? 1);
                      return `'${tgt?.label ?? fb.to}' (${used}/${max} rounds used)`;
                    })
                    .join(', ');
                  const multiHint =
                    outgoingFeedbackEdges.length > 1
                      ? ' Use [FEEDBACK_NEEDED: <Agent Name>] to target a specific agent, or [FEEDBACK_NEEDED] to loop back cleanly.'
                      : '';
                  return [
                    `FEEDBACK LOOP DECISION (Target: ${targets}):`,
                    `Critically evaluate whether upstream work obeys every requirement, test expectation, and attached rule.${multiHint}`,
                    'ONLY if real defects, bugs, or rule mismatches remain (and rounds are left), include [FEEDBACK_NEEDED] followed by exact rework instructions so the upstream agent can fix them.',
                    'If upstream work satisfies all requirements, do NOT emit [FEEDBACK_NEEDED] — state your passing verification clearly so execution advances.',
                  ].join('\n');
                })()
              : '';

          const toolGuidance =
            combinedTools.length > 0
              ? [
                  `You have ${combinedTools.length} live tool(s) running on the user's machine (${combinedTools.map((t) => t.name).join(', ')}).`,
                  `Paths — Home: ${homeDir} | Desktop: ${desktopDir} | Workspace: ${process.cwd()}`,
                  'For creating/generating images or illustrations, ALWAYS call generate_image first (never use python3/PIL or drawing scripts). If generate_image returns IMAGE_GENERATION_NOT_SUPPORTED, stop and inform the user clearly that AI image generation is not supported by this provider/model without writing fallback scripts.',
                  'Execute shell/file tasks directly via your connected tools (combine related steps cleanly to minimize round-trips).',
                  'If your task generates an output file for delivery or download, emit [OUTPUT_FILE: /absolute/path/to/file] in your final response.',
                ].join('\n')
              : '';

          const systemPrompt = [basePersona, feedbackGuidance, toolGuidance, ...contextDirectives]
            .filter(Boolean)
            .join('\n\n');

          const taskSections: string[] = [];
          const activeFeedback = ctx.feedbackDirectives.get(nodeId);
          const priorAttempt = ctx.nodeOutputs.get(nodeId);
          if (activeFeedback) {
            taskSections.push(
              `FEEDBACK FROM '${activeFeedback.fromLabel}' (FIX ROUND #${activeFeedback.round}):\n${activeFeedback.instructions}\n\nRevise and fix the issues above cleanly so verification passes.`
            );
            if (priorAttempt) {
              taskSections.push(`YOUR PREVIOUS OUTPUT (TO REVISE):\n${priorAttempt}`);
            }
            ctx.feedbackDirectives.delete(nodeId);
          }
          if (attachedTasks.length > 0) {
            taskSections.push(`PRIMARY TASK INSTRUCTIONS:\n${attachedTasks.join('\n\n')}`);
          }
          if (node.userPrompt?.trim()) {
            taskSections.push(node.userPrompt.trim());
          }
          if (upstreamData) {
            taskSections.push(`UPSTREAM INPUT / CONTEXT:\n${upstreamData}`);
          }
          const userPrompt = taskSections.join('\n\n') || `Execute ${node.label}`;

          const llmRes = await invokeLlm({
            provider,
            systemPrompt,
            userPrompt,
            apiKeyOverride: node.apiKeyOverride,
            modelOverride: node.modelOverride,
            tools: combinedTools.length > 0 ? combinedTools : undefined,
            maxTurns: node.maxTurns,
            temperature: node.temperature,
            topP: node.topP,
            maxOutputTokens: node.maxOutputTokens,
            onToolCall:
              combinedTools.length > 0
                ? async (toolName, args) => {
                    if (ctx.controller.signal.aborted) {
                      throw new Error('Aborted by user');
                    }
                    step.outputPreview = `Running tool ${toolName}...`;
                    this.persistAndEmit(ctx.run);
                    if (waToolbox?.hasTool(toolName)) {
                      return waToolbox.callTool(toolName, args);
                    }
                    if (localToolbox?.hasTool(toolName)) {
                      return localToolbox.callTool(toolName, args);
                    }
                    if (toolbox) {
                      return toolbox.callTool(toolName, args);
                    }
                    return `Unknown tool '${toolName}'.`;
                  }
                : undefined,
            signal: ctx.controller.signal,
            dryRun: ctx.dryRun,
          });
          outputText = llmRes.text;

          // Evaluate conditional Agent->Agent feedback loop decision if this Agent flagged [FEEDBACK_NEEDED].
          if (!ctx.dryRun && outgoingFeedbackEdges.length > 0 && /\[FEEDBACK_NEEDED(?::[^\]]+)?\]/i.test(outputText)) {
            const targetHintMatch = outputText.match(/\[FEEDBACK_NEEDED\s*:\s*([^\]]+)\]/i);
            const hintedName = targetHintMatch?.[1]?.trim().toLowerCase() || '';
            const cleanFeedbackText = outputText.replace(/\[FEEDBACK_NEEDED(?::[^\]]+)?\]/gi, '').trim();

            const candidateEdges = hintedName
              ? outgoingFeedbackEdges.filter((fb) => {
                  const tgtLabel = (ctx.flow.nodes.find((n) => n.id === fb.to)?.label ?? fb.to).toLowerCase();
                  return tgtLabel.includes(hintedName) || fb.to.toLowerCase() === hintedName;
                })
              : outgoingFeedbackEdges;

            const eligibleEdges = (candidateEdges.length > 0 ? candidateEdges : outgoingFeedbackEdges).filter((fb) => {
              const used = ctx.feedbackCounts.get(fb.id) ?? 0;
              const max = Math.max(1, fb.maxFeedbackLoops ?? 1);
              const tgtIdx = ctx.run.order.indexOf(fb.to);
              return used < max && tgtIdx >= 0 && tgtIdx <= orderIdx;
            });

            if (eligibleEdges.length > 0) {
              let earliestIdx = orderIdx;
              const targetLabels: string[] = [];
              for (const fb of eligibleEdges) {
                const targetIdx = ctx.run.order.indexOf(fb.to);
                const targetNode = ctx.flow.nodes.find((n) => n.id === fb.to);
                const nextRound = (ctx.feedbackCounts.get(fb.id) ?? 0) + 1;
                const maxRounds = Math.max(1, fb.maxFeedbackLoops ?? 1);
                ctx.feedbackCounts.set(fb.id, nextRound);
                ctx.feedbackDirectives.set(fb.to, {
                  fromLabel: node.label,
                  instructions: cleanFeedbackText || outputText,
                  round: nextRound,
                });
                if (targetIdx < earliestIdx) earliestIdx = targetIdx;
                targetLabels.push(`${targetNode?.label ?? fb.to} (${nextRound}/${maxRounds})`);
              }
              jumpToOrderIdx = earliestIdx;
              outputText = `[Feedback -> ${targetLabels.join(', ')}] ${cleanFeedbackText}`;
            } else {
              outputText = `[Feedback loop budget reached] ${cleanFeedbackText}`;
            }
          }
          // Capture any [OUTPUT_FILE: /path/to/file] produced by the agent into persisted FlowAssets.
          const outputFilePattern = /\[OUTPUT_FILE:\s*([^\]]+?)\]/gi;
          const matches = Array.from(outputText.matchAll(outputFilePattern));
          if (matches.length > 0) {
            const existingPaths = new Set((ctx.run.outputAssets ?? []).map((a) => a.localPath));
            const nextAssets = [...(ctx.run.outputAssets ?? [])];
            for (const m of matches) {
              const rawTarget = (m[1] ?? '').trim().replace(/^["']|["']$/g, '');
              if (!rawTarget) continue;
              const resolvedTarget = rawTarget.startsWith('~/')
                ? path.join(os.homedir(), rawTarget.slice(2))
                : path.isAbsolute(rawTarget)
                  ? rawTarget
                  : path.resolve(process.cwd(), rawTarget);
              if (fs.existsSync(resolvedTarget) && fs.statSync(resolvedTarget).isFile()) {
                const copied = copyDiskFileAsAsset(resolvedTarget);
                if (copied && !existingPaths.has(copied.localPath)) {
                  this.store.saveAsset(copied);
                  existingPaths.add(copied.localPath);
                  nextAssets.push(copied);
                }
              }
            }
            ctx.run.outputAssets = nextAssets;
            outputText = outputText
              .replace(outputFilePattern, (_full, rawPath: string) => `[Output File: ${path.basename(rawPath.trim())}]`)
              .trim();
          }
          if (llmRes.toolCallsMade && llmRes.toolCallsMade.length > 0) {
            stepToolCalls = llmRes.toolCallsMade.length;
            stepToolNames = Array.from(new Set(llmRes.toolCallsMade.map((tc) => tc.name)));
            const summary = llmRes.toolCallsMade
              .map((tc) => `${tc.name}(${JSON.stringify(tc.args).slice(0, 80)}) -> ${tc.result.slice(0, 120)}`)
              .join(' | ');
            outputText = outputText ? `${outputText}\n\n[Tools Executed: ${summary}]` : `[Tools Executed: ${summary}]`;
          }
          tokensUsed = llmRes.tokensUsed;
          inputTokens = llmRes.inputTokens;
          outputTokens = llmRes.outputTokens;
          cachedTokens = llmRes.cachedTokens;
          reasoningTokens = llmRes.reasoningTokens;
          stepModel = llmRes.model;
          stepTurns = llmRes.turns;
          stepMcpToolCount = combinedTools.length;
          const pricing = estimateModelCostUsd({
            provider: provider.kind,
            model: llmRes.model,
            baseUrl: provider.baseUrl,
            inputTokens,
            outputTokens,
            cachedTokens,
          });
          stepCostUsd = pricing.costUsd;
          stepPricingStatus = pricing.pricingStatus;
        } finally {
          await toolbox?.close();
        }
      } else if (node.kind === 'output') {
        const runAssets = ctx.run.outputAssets ?? [];
        const assetSummary =
          runAssets.length > 0 ? `\n\nProduced file(s): ${runAssets.map((a) => a.name).join(', ')}` : '';
        if (!ctx.dryRun) {
          if (node.outputTarget === 'webhook' && node.outputWebhookUrl) {
            await fetch(node.outputWebhookUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: ctx.controller.signal,
              body: JSON.stringify({
                flowId: ctx.flow.id,
                flowName: ctx.flow.name,
                output: combinedInput,
                assets: runAssets.map((a) => ({
                  id: a.id,
                  name: a.name,
                  kind: a.kind,
                  mimeType: a.mimeType,
                  sizeBytes: a.sizeBytes,
                })),
              }),
            });
          } else if (node.outputTarget === 'email') {
            const emailInt = this.store.getRawAppIntegration('email');
            const emailTo = emailInt?.config.to || emailInt?.config.user;
            if (emailInt?.enabled && emailInt.config.host && emailTo) {
              const smtpAuth = await resolveSmtpAuthConfig(this.store, emailInt);
              const transporter = nodemailer.createTransport({
                host: emailInt.config.host,
                port: Number(emailInt.config.port || 587),
                secure: emailInt.config.secure === 'true',
                auth: smtpAuth,
              });
              await transporter.sendMail({
                from: emailInt.config.from || emailInt.config.user,
                to: emailTo,
                subject: `[Kinatik] ${ctx.flow.name}`,
                text: combinedInput,
                attachments: runAssets
                  .filter((a) => fs.existsSync(a.localPath))
                  .map((a) => ({
                    filename: a.name,
                    path: a.localPath,
                    contentType: a.mimeType,
                  })),
              });
            }
          } else if (node.outputTarget === 'teams') {
            if (this.teamsSender) {
              await this.teamsSender(`[${ctx.flow.name}] ${combinedInput}${assetSummary}`, ctx.replyContext?.teamsReplyUrl);
            } else {
              const teamsInt = this.store.getRawAppIntegration('teams');
              if (teamsInt?.enabled && teamsInt.config.webhookUrl) {
                await fetch(teamsInt.config.webhookUrl, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  signal: ctx.controller.signal,
                  body: JSON.stringify(
                    buildTeamsWebhookPayload(teamsInt.config.webhookUrl, `[${ctx.flow.name}] ${combinedInput}${assetSummary}`)
                  ),
                });
              }
            }
          } else if (node.outputTarget === 'slack') {
            if (this.slackSender) {
              await this.slackSender(
                ctx.replyContext?.slackChannel,
                `${combinedInput}${assetSummary}`,
                ctx.replyContext?.slackThreadTs
              );
            } else {
              const slackInt = this.store.getRawAppIntegration('slack');
              if (slackInt?.enabled && slackInt.config.webhookUrl) {
                await fetch(slackInt.config.webhookUrl, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  signal: ctx.controller.signal,
                  body: JSON.stringify({ text: `[${ctx.flow.name}] ${combinedInput}${assetSummary}` }),
                });
              }
            }
          } else if (node.outputTarget === 'whatsapp') {
            const waInt = this.store.getRawAppIntegration('whatsapp');
            const defaultLinkedPhone =
              this.whatsappDefaultPhone?.() || waInt?.config.connectedPhone || '';
            const target =
              waInt?.config.mode === 'cloud_api'
                ? waInt.config.defaultTo || ''
                : ctx.replyContext?.whatsappJid || defaultLinkedPhone || waInt?.config.defaultTo || '';
            if (!target) {
              throw new Error(
                'WhatsApp is not connected. Pair your WhatsApp number in Connections -> Channels & Apps.'
              );
            }
            if (waInt?.config.mode === 'cloud_api') {
              await this.sendWhatsAppText(target, `${combinedInput}${assetSummary}`, ctx.controller.signal);
            } else {
              if (combinedInput.trim()) {
                await this.sendWhatsAppText(target, combinedInput, ctx.controller.signal);
              }
              if (runAssets.length > 0 && this.whatsappAssetSender) {
                for (const asset of runAssets) {
                  await this.whatsappAssetSender(target, asset, asset.name);
                }
              }
            }
          }
        }
        outputText = `[Delivered -> ${node.outputTarget ?? node.label}] ${combinedInput}`;
        ctx.run.finalOutput = combinedInput;
      }

      if (ctx.controller.signal.aborted) {
        step.status = 'skipped';
        this.finalizeRun(ctx, 'stopped');
        return { ok: false };
      }

      const latencyMs = Math.max(1, Date.now() - start);
      ctx.nodeOutputs.set(nodeId, outputText);
      if (node.kind !== 'output') {
        ctx.run.finalOutput = outputText;
      }

      step.status = 'completed';
      step.latencyMs = latencyMs;
      step.tokensUsed = tokensUsed;
      step.inputTokens = inputTokens;
      step.outputTokens = outputTokens;
      step.cachedTokens = cachedTokens;
      step.reasoningTokens = reasoningTokens;
      step.costUsd = stepCostUsd;
      step.pricingStatus = stepPricingStatus;
      step.model = stepModel;
      step.toolCalls = stepToolCalls;
      if (stepToolNames.length > 0) step.toolNames = stepToolNames;
      if (stepTurns > 0) step.turns = stepTurns;
      if (stepMcpToolCount > 0) step.mcpToolCount = stepMcpToolCount;
      step.outputPreview = outputText.slice(0, 400);
      ctx.run.totalLatencyMs += latencyMs;
      Object.assign(ctx.run, rollupRunTelemetry(ctx.run.steps));
      if (jumpToOrderIdx !== undefined) {
        this.enqueueFeedbackRoundTraces(ctx, jumpToOrderIdx, orderIdx);
      } else {
        this.persistAndEmit(ctx.run);
      }
      return { ok: true, jumpToOrderIdx };
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - start);
      const message = err instanceof Error ? err.message : String(err);

      if (ctx.controller.signal.aborted) {
        step.status = 'skipped';
        step.error = 'Aborted by user';
        this.finalizeRun(ctx, 'stopped');
        return { ok: false };
      }

      step.status = 'error';
      step.latencyMs = latencyMs;
      step.error = message;
      ctx.run.totalLatencyMs += latencyMs;
      ctx.run.error = `Block '${node.label}' failed: ${message}`;
      this.finalizeRun(ctx, 'error');
      return { ok: false };
    }
  }

  private finalizeRun(ctx: ActiveExecution, status: 'completed' | 'stopped' | 'error'): void {
    // Keep terminal 'stopped' status immutable if an aborted step finishes slightly later.
    if (ctx.run.status === 'stopped' && status === 'stopped' && !this.active.has(ctx.run.id)) {
      return;
    }
    if (ctx.run.status === 'stopped' && status !== 'stopped') {
      return;
    }
    ctx.run.status = status;
    ctx.run.finishedAt = new Date().toISOString();
    if (status === 'stopped') {
      for (const s of ctx.run.steps) {
        if (s.status === 'pending' || s.status === 'running') {
          s.status = 'skipped';
        }
      }
    }
    this.persistAndEmit(ctx.run);
    this.active.delete(ctx.run.id);
  }

  private persistAndEmit(run: ExecutionRun): void {
    this.store.saveExecutionRun(run);
    // Emit a cloned snapshot so SSE listeners observe an immutable state transition.
    this.emit('run_update', structuredClone(run));
  }
}
