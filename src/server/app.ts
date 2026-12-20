import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { ImapFlow } from 'imapflow';
import Fastify, { FastifyInstance } from 'fastify';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { AppIntegrationKind, ExecutionRun, FlowRecord, McpBlockConfig } from '../shared/types.js';
import { parseGitHubMarkdownUrl, parseMarkdownSkill, saveAssetFromBase64 } from './assets.js';
import { KinatikStore, validateFlowGraph } from './db.js';
import {
  EmailOAuthManager,
  EmailOAuthProvider,
  formatFriendlyEmailAuthError,
  resolveEmailOAuthCredentials,
  resolveImapAuthConfig,
  resolveSmtpAuthConfig,
  sharedEmailOAuth,
} from './emailOAuth.js';
import { WorkflowExecutor } from './executor.js';
import { WHATSAPP_CONNECTOR_TOOLS } from './localTools.js';
import { executeMcpBlock } from './mcpClient.js';
import { buildTeamsWebhookPayload, MessagingCoordinator } from './messaging.js';
import { fetchProviderModels, invokeLlm } from './providers.js';
import { TriggerScheduler } from './triggers.js';
import { WhatsAppManager } from './whatsapp.js';

const flowAssetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  mimeType: z.string().min(1),
  kind: z.enum(['image', 'video', 'audio', 'file']),
  sizeBytes: z.number(),
  localPath: z.string().min(1),
  createdAt: z.string().min(1),
});

const flowNodeSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['trigger', 'agent', 'mcp', 'skill', 'rule', 'prompt', 'attachment', 'output']),
  shape: z.enum(['circle', 'card', 'square']).optional(),
  label: z.string().min(1),
  shortCode: z.string().optional(),
  glyph: z.string().min(1),
  x: z.number(),
  y: z.number(),
  providerId: z.string().optional(),
  apiKeyOverride: z.string().optional(),
  modelOverride: z.string().optional(),
  systemPrompt: z.string().optional(),
  userPrompt: z.string().optional(),
  preview: z.string().optional(),
  fullText: z.string().optional(),
  connectors: z
    .array(
      z.object({
        id: z.string(),
        kind: z.enum(['mcp', 'sub_agent', 'skill', 'rule', 'prompt']),
        label: z.string(),
        shortCode: z.string().optional(),
        content: z.string().optional(),
      })
    )
    .optional(),
  localTools: z.array(z.string()).optional(),
  triggerConfig: z
    .object({
      type: z.enum(['whatsapp', 'teams', 'slack', 'email', 'api', 'schedule']),
      hookSlug: z.string().optional(),
      requireApiKey: z.boolean().optional(),
      scheduleMode: z.enum(['once', 'periodic']).optional(),
      cron: z.string().optional(),
      runAt: z.string().optional(),
      enabled: z.boolean().optional(),
      whatsappPhone: z.string().optional(),
      whatsappVerifyToken: z.string().optional(),
      messageMatchMode: z.enum(['any', 'contains', 'exact', 'starts_with', 'regex']).optional(),
      messagePattern: z.string().optional(),
      senderFilter: z.string().optional(),
      confirmationPrompt: z.string().optional(),
      emailRuleMatch: z.enum(['all', 'any']).optional(),
      emailRules: z
        .array(
          z.object({
            id: z.string().min(1),
            field: z.enum(['from', 'to', 'subject', 'body', 'any']),
            operator: z.enum(['contains', 'not_contains', 'equals', 'starts_with', 'ends_with', 'regex']),
            value: z.string(),
            caseSensitive: z.boolean().optional(),
          })
        )
        .optional(),
      inputAttachments: z.array(flowAssetSchema).optional(),
    })
    .optional(),
  attachments: z.array(flowAssetSchema).optional(),
  mcpConfig: z
    .object({
      transport: z.enum(['stdio', 'http', 'whatsapp']),
      command: z.string().optional(),
      args: z.array(z.string()).optional(),
      env: z.record(z.string()).optional(),
      url: z.string().optional(),
      headers: z.record(z.string()).optional(),
      toolName: z.string().optional(),
      toolArgsJson: z.string().optional(),
      discoveredTools: z.array(z.string()).optional(),
      enabledTools: z.array(z.string()).optional(),
      whatsappRecipients: z
        .array(
          z.object({
            name: z.string().optional(),
            phone: z.string(),
          })
        )
        .optional(),
      whatsappTemplateHint: z.string().optional(),
    })
    .optional(),
  outputTarget: z.enum(['log', 'whatsapp', 'email', 'teams', 'slack', 'webhook']).optional(),
  outputWebhookUrl: z.string().optional(),
});

const flowEdgeSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  fromHandle: z.string().optional(),
  toHandle: z.string().optional(),
  fromPort: z.number().optional(),
  toPort: z.number().optional(),
  label: z.string().optional(),
  color: z.string().optional(),
  dashed: z.boolean().optional(),
  edgeKind: z.enum(['forward', 'feedback']).optional(),
  maxFeedbackLoops: z.number().int().min(1).max(10).optional(),
});

const saveFlowSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  description: z.string().optional().default(''),
  category: z.string().optional().default('General'),
  status: z.enum(['published', 'draft']).optional().default('draft'),
  nodes: z.array(flowNodeSchema),
  edges: z.array(flowEdgeSchema),
});

export interface BuildServerOptions {
  dbPath?: string;
  clientDistDir?: string;
  logger?: boolean;
  emailOAuth?: EmailOAuthManager;
}

export interface KinatikServerContext {
  app: FastifyInstance;
  store: KinatikStore;
  executor: WorkflowExecutor;
  scheduler: TriggerScheduler;
  whatsapp: WhatsAppManager;
  messaging: MessagingCoordinator;
}

/**
 * Create and configure the Kinatik Fastify HTTP server, API routes, SSE stream, and trigger hooks.
 *
 * @param opts Optional database path and static client directory overrides.
 * @returns Initialized Fastify server and core runtime services.
 */
export async function buildKinatikServer(
  opts: BuildServerOptions = {}
): Promise<KinatikServerContext> {
  const store = new KinatikStore(opts.dbPath);
  const executor = new WorkflowExecutor(store);
  const scheduler = new TriggerScheduler(store, executor);
  const whatsapp = new WhatsAppManager(store, executor);
  const messaging = new MessagingCoordinator(store, executor);
  const emailOAuth = opts.emailOAuth ?? sharedEmailOAuth;

  executor.setWhatsAppSender((target, text) => whatsapp.sendMessage(target, text));
  executor.setWhatsAppAssetSender((target, asset, caption) => whatsapp.sendAsset(target, asset, caption));
  executor.setWhatsAppDefaultPhone(() => whatsapp.getSnapshot().phoneNumber);
  executor.setSlackSender((channel, text, threadTs) => messaging.sendSlackMessage(channel, text, threadTs));
  executor.setTeamsSender((text, replyUrl) => messaging.sendTeamsMessage(text, replyUrl));

  whatsapp.setInboundHandler(async ({ senderPhone, remoteJid, text, sendReply }) => {
    await messaging.handleInboundChat({
      channel: 'whatsapp',
      senderKey: senderPhone,
      replyTarget: remoteJid,
      messageText: text,
      sendReply,
    });
  });

  // Heal any stale running/paused executions left behind by a prior daemon restart/exit.
  store.markOrphanedRunsStopped();
  scheduler.reloadAll();
  if (opts.dbPath !== ':memory:') {
    void whatsapp.resumeIfPaired();
    void messaging.reloadListeners();
  }

  // Allow 40MB payloads so base64 file/media uploads up to 25MB raw complete without multipart plugins.
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 40 * 1024 * 1024 });
  await app.register(cors, { origin: true });

  const getSessionToken = (headers: Record<string, unknown>): string | undefined => {
    const token = headers['x-kinatik-session'];
    return typeof token === 'string' && token.trim() ? token.trim() : undefined;
  };

  const getSessionUser = (headers: Record<string, unknown>) =>
    store.getSessionUser(getSessionToken(headers));

  const getRequestUserId = (headers: Record<string, unknown>): string | undefined => {
    const previewHeader = headers['x-kinatik-user-id'] ?? headers['x-kuroflow-user-id'];
    const previewId = typeof previewHeader === 'string' && previewHeader.trim() ? previewHeader.trim() : undefined;
    const sessionUser = getSessionUser(headers);
    if (sessionUser) {
      // Only authenticated Admins may use the "Use Role" preview switcher; non-admins stay strictly scoped.
      return sessionUser.role === 'admin' && previewId ? previewId : sessionUser.id;
    }
    return previewId;
  };

  const isDryRunRequest = (headers: Record<string, unknown>): boolean =>
    (headers['x-kinatik-dry-run'] ?? headers['x-kuroflow-dry-run']) === 'true';

  // Enforce workspace role permissions using the resolved session or active workspace user.
  const canEdit = (userIdHeader: unknown): boolean => {
    const userId = typeof userIdHeader === 'string' ? userIdHeader : store.getSetting('active_user_id');
    if (!userId) return true;
    const user = store.listUsers().find((u) => u.id === userId);
    if (!user) return true;
    return user.role === 'admin' || user.role === 'editor';
  };

  const isAdmin = (userIdHeader: unknown): boolean => {
    const userId = typeof userIdHeader === 'string' ? userIdHeader : store.getSetting('active_user_id');
    if (!userId) return true;
    const user = store.listUsers().find((u) => u.id === userId);
    if (!user) return true;
    return user.role === 'admin';
  };

  app.get('/api/health', async () => ({
    ok: true,
    service: 'kinatik',
    activeSchedules: scheduler.activeCount(),
    timestamp: new Date().toISOString(),
  }));

  // Authentication routes: account creation (defaults to Admin creator), email/password login, session check, & logout.
  app.get('/api/auth/me', async (req) => {
    const user = getSessionUser(req.headers);
    const users = store.listUsers();
    return {
      user,
      hasPasswordAccounts: users.some((u) => Boolean(u.hasPassword)),
    };
  });

  app.post('/api/auth/signup', async (req, reply) => {
    const schema = z.object({
      name: z.string().trim().min(1, 'Name is required'),
      email: z.string().trim().email('Enter a valid email address'),
      password: z.string().min(6, 'Password must be at least 6 characters'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid signup details' });
    }
    try {
      // Account creators via Sign Up default to Admin so they can invite teammates and promote/demote roles.
      const user = store.createUser({
        name: parsed.data.name,
        email: parsed.data.email,
        password: parsed.data.password,
        role: 'admin',
      });
      const session = store.createSession(user.id);
      store.setSetting('active_user_id', user.id);
      return reply.code(201).send({ user, sessionToken: session.token });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = msg.toLowerCase().includes('already exists') ? 409 : 400;
      return reply.code(code).send({ error: msg });
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const schema = z.object({
      email: z.string().trim().email('Enter a valid email address'),
      password: z.string().min(1, 'Password is required'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid login payload' });
    }
    const user = store.authenticateUser(parsed.data.email, parsed.data.password);
    if (!user) {
      return reply.code(401).send({ error: 'Invalid email or password.' });
    }
    const session = store.createSession(user.id);
    store.setSetting('active_user_id', user.id);
    return { user, sessionToken: session.token };
  });

  app.post('/api/auth/logout', async (req) => {
    store.deleteSession(getSessionToken(req.headers));
    return { ok: true };
  });

  app.post('/api/auth/change-password', async (req, reply) => {
    const sessionUser = getSessionUser(req.headers);
    if (!sessionUser) {
      return reply.code(401).send({ error: 'Sign in before changing your password.' });
    }
    const schema = z.object({
      currentPassword: z.string().min(1, 'Current password is required'),
      newPassword: z.string().min(6, 'New password must be at least 6 characters'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid password change payload' });
    }
    const verified = store.authenticateUser(sessionUser.email, parsed.data.currentPassword);
    if (!verified) {
      return reply.code(401).send({ error: 'Current password is incorrect.' });
    }
    const updated = store.updateUserPassword(sessionUser.id, parsed.data.newPassword);
    return { ok: true, user: updated };
  });

  app.get('/api/overview', async () => ({
    flows: store.listFlows(),
  }));

  app.get('/api/flows', async () => ({
    flows: store.listFlows(),
  }));

  app.get<{ Params: { id: string } }>('/api/flows/:id', async (req, reply) => {
    const flow = store.getFlow(req.params.id);
    if (!flow) {
      return reply.code(404).send({ error: 'Flow not found' });
    }
    return { flow };
  });

  app.post('/api/flows', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot create or modify flows.' });
    }
    const parsed = saveFlowSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid flow payload' });
    }
    try {
      const id = parsed.data.id || `flow_${crypto.randomUUID().slice(0, 8)}`;
      const saved = store.saveFlow({ ...parsed.data, id });
      scheduler.reloadAll();
      return reply.code(201).send({ flow: saved });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put<{ Params: { id: string } }>('/api/flows/:id', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot modify flows.' });
    }
    const parsed = saveFlowSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid flow payload' });
    }
    try {
      const saved = store.saveFlow({ ...parsed.data, id: req.params.id });
      scheduler.reloadAll();
      return { flow: saved };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete<{ Params: { id: string } }>('/api/flows/:id', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot delete flows.' });
    }
    const deleted = store.deleteFlow(req.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Flow not found' });
    scheduler.reloadAll();
    return { deleted: true };
  });

  app.get<{ Params: { id: string } }>('/api/flows/:id/export', async (req, reply) => {
    const flow = store.getFlow(req.params.id);
    if (!flow) return reply.code(404).send({ error: 'Flow not found' });

    // Strip per-node API keys on export so secrets are never accidentally shared.
    const sanitized: FlowRecord = {
      ...flow,
      nodes: flow.nodes.map((n) => ({ ...n, apiKeyOverride: undefined })),
    };
    return { format: 'kinatik/v1', flow: sanitized };
  });

  app.post('/api/flows/import', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot import flows.' });
    }
    const body = req.body as { flow?: unknown } & Record<string, unknown>;
    const rawFlow = body?.flow ?? body;
    const parsed = saveFlowSchema.safeParse(rawFlow);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid import JSON' });
    }
    try {
      validateFlowGraph(parsed.data.nodes, parsed.data.edges);
      const id = `flow_${crypto.randomUUID().slice(0, 8)}`;
      const saved = store.saveFlow({ ...parsed.data, id, status: 'draft' });
      scheduler.reloadAll();
      return reply.code(201).send({ flow: saved });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Execution endpoints: One-Shot, Step-by-Step, Run-from-Block, Stop, and SSE stream
  app.post<{ Params: { id: string } }>('/api/flows/:id/run', async (req, reply) => {
    const flow = store.getFlow(req.params.id);
    if (!flow) return reply.code(404).send({ error: 'Flow not found' });

    const bodySchema = z.object({
      mode: z.enum(['one_shot', 'step', 'from_block']).default('one_shot'),
      startNodeId: z.string().optional(),
      inputPayload: z.unknown().optional(),
      dryRun: z.boolean().optional().default(false),
    });
    const parsed = bodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid run options' });
    }

    try {
      const run = executor.startRun({
        flow,
        mode: parsed.data.mode,
        startNodeId: parsed.data.startNodeId,
        inputPayload: parsed.data.inputPayload,
        dryRun: parsed.data.dryRun,
        triggerSource: 'Studio',
      });
      return reply.code(202).send({ run });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Params: { id: string } }>('/api/flows/:id/runs', async (req) => ({
    runs: store.listExecutionRuns(req.params.id, 30),
  }));

  app.get<{ Params: { id: string } }>('/api/flows/:id/analytics', async (req, reply) => {
    const analytics = store.getFlowAnalytics(req.params.id);
    if (!analytics) {
      return reply.code(404).send({ error: 'Flow not found' });
    }
    return { analytics };
  });

  app.get<{ Params: { runId: string } }>('/api/runs/:runId', async (req, reply) => {
    const run = executor.getRun(req.params.runId);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    return { run };
  });

  app.post<{ Params: { runId: string } }>('/api/runs/:runId/step', async (req, reply) => {
    try {
      const run = await executor.advanceStep(req.params.runId);
      return { run };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Params: { id: string } }>('/api/flows/:id/stop', async (req) => {
    const result = executor.stopAllForFlow(req.params.id);
    return { stoppedCount: result.stoppedCount, run: result.latestRun };
  });

  app.post<{ Params: { runId: string } }>('/api/runs/:runId/stop', async (req, reply) => {
    const run = executor.stopRun(req.params.runId);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    return { run };
  });

  app.get<{ Params: { runId: string } }>('/api/runs/:runId/stream', async (req, reply) => {
    const initial = executor.getRun(req.params.runId);
    if (!initial) return reply.code(404).send({ error: 'Run not found' });

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    const writeEvent = (run: ExecutionRun) => {
      reply.raw.write(`data: ${JSON.stringify(run)}\n\n`);
    };

    writeEvent(initial);

    const onUpdate = (run: ExecutionRun) => {
      if (run.id !== req.params.runId) return;
      writeEvent(run);
      if (run.status === 'completed' || run.status === 'error' || run.status === 'stopped') {
        cleanup();
        reply.raw.end();
      }
    };

    const cleanup = () => {
      executor.off('run_update', onUpdate);
    };

    executor.on('run_update', onUpdate);
    req.raw.on('close', cleanup);
    return reply;
  });

  /**
   * Long-lived SSE stream per workflow so background triggers (WhatsApp, Slack, Teams,
   * Email, Schedules) animate the open Studio canvas live without requiring a page reload.
   */
  app.get<{ Params: { id: string } }>('/api/flows/:id/stream', async (req, reply) => {
    const flow = store.getFlow(req.params.id);
    if (!flow) return reply.code(404).send({ error: 'Flow not found' });

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    reply.raw.write(': connected\n\n');

    const recent = store.listExecutionRuns(req.params.id, 1)[0];
    if (recent && (recent.status === 'running' || recent.status === 'paused')) {
      reply.raw.write(`data: ${JSON.stringify(recent)}\n\n`);
    }

    const onUpdate = (run: ExecutionRun) => {
      if (run.flowId !== req.params.id) return;
      reply.raw.write(`data: ${JSON.stringify(run)}\n\n`);
    };

    const keepalive = setInterval(() => {
      reply.raw.write(': keepalive\n\n');
    }, 25000);

    const cleanup = () => {
      clearInterval(keepalive);
      executor.off('run_update', onUpdate);
    };

    executor.on('run_update', onUpdate);
    req.raw.on('close', cleanup);
    return reply;
  });

  // Trigger webhooks: Local API & WhatsApp inbound webhook
  app.post<{ Params: { slug: string } }>('/api/hooks/:slug', async (req, reply) => {
    const match = store.findFlowByHookSlug('api', req.params.slug);
    if (!match) {
      return reply.code(404).send({ error: `No Local API trigger registered for '${req.params.slug}'.` });
    }
    if (match.triggerNode.triggerConfig?.requireApiKey) {
      const auth = req.headers.authorization;
      const headerKey =
        typeof req.headers['x-api-key'] === 'string'
          ? req.headers['x-api-key']
          : auth?.startsWith('Bearer ')
            ? auth.slice(7)
            : '';
      if (!store.verifyApiKey(headerKey)) {
        return reply.code(401).send({ error: 'Invalid or missing Kinatik API key.' });
      }
    }

    const dryRun = isDryRunRequest(req.headers);
    const run = executor.startRun({
      flow: match.flow,
      mode: 'from_block',
      startNodeId: match.triggerNode.id,
      triggerSource: 'Local API',
      inputPayload: req.body ?? {},
      dryRun,
    });
    const completed = await executor.waitForCompletion(run.id);
    return { run: completed };
  });

  app.get<{ Params: { slug: string }; Querystring: Record<string, string> }>(
    '/api/hooks/whatsapp/:slug',
    async (req, reply) => {
      const match = store.findFlowByHookSlug('whatsapp', req.params.slug);
      if (!match) return reply.code(404).send({ error: 'WhatsApp trigger not found' });
      const challenge = req.query['hub.challenge'];
      const verifyToken = req.query['hub.verify_token'];
      const expected = match.triggerNode.triggerConfig?.whatsappVerifyToken;
      if (expected && verifyToken !== expected) {
        return reply.code(403).send('Verification token mismatch');
      }
      return reply.send(challenge || 'ok');
    }
  );

  app.post<{ Params: { slug: string } }>('/api/hooks/whatsapp/:slug', async (req, reply) => {
    const match = store.findFlowByHookSlug('whatsapp', req.params.slug);
    if (!match) {
      return reply.code(404).send({ error: `No WhatsApp trigger registered for '${req.params.slug}'.` });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const messageText =
      typeof body.message === 'string'
        ? body.message
        : typeof body.Body === 'string'
          ? body.Body
          : typeof body.text === 'string'
            ? body.text
            : JSON.stringify(body);
    const sender = typeof body.from === 'string' ? body.from : typeof body.From === 'string' ? body.From : 'whatsapp-user';
    const dryRun = isDryRunRequest(req.headers);

    const result = await messaging.handleInboundChat({
      channel: 'whatsapp',
      senderKey: sender.replace(/[^\d]/g, '') || sender,
      replyTarget: sender,
      messageText,
      hookSlug: req.params.slug,
      rawPayload: body,
      dryRun,
      sendReply: async (replyText) => {
        const waInt = store.getRawAppIntegration('whatsapp');
        if (whatsapp.getSnapshot().status === 'connected' && /\d/.test(sender)) {
          await whatsapp.sendMessage(sender, replyText).catch(() => {});
        } else if (waInt?.enabled && waInt.config.mode === 'cloud_api' && waInt.config.phoneNumberId && waInt.secrets.accessToken) {
          await fetch(`https://graph.facebook.com/v20.0/${waInt.config.phoneNumberId}/messages`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${waInt.secrets.accessToken}`,
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: sender,
              type: 'text',
              text: { body: replyText },
            }),
          }).catch(() => {});
        }
      },
    });

    const completed = result.runs[0] ? await executor.waitForCompletion(result.runs[0].id) : null;
    return {
      action: result.action,
      replyText: result.replyText ?? null,
      pendingCount: result.pendingCount ?? 0,
      run: completed,
    };
  });

  app.post<{ Params: { slug: string } }>('/api/hooks/teams/:slug', async (req, reply) => {
    const match = store.findFlowByHookSlug('teams', req.params.slug);
    if (!match) {
      return reply.code(404).send({ error: `No Teams trigger registered for '${req.params.slug}'.` });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fromObj = (body.from ?? {}) as { id?: string; name?: string };
    const sender =
      (typeof body.sender === 'string' ? body.sender : undefined) ||
      fromObj.id ||
      fromObj.name ||
      'teams-user';
    const rawText = typeof body.text === 'string' ? body.text : typeof body.message === 'string' ? body.message : '';
    const messageText = rawText.replace(/<at>.*?<\/at>/gi, '').trim();
    const dryRun = isDryRunRequest(req.headers);

    const result = await messaging.handleInboundChat({
      channel: 'teams',
      senderKey: sender,
      replyTarget: typeof body.serviceUrl === 'string' ? body.serviceUrl : sender,
      messageText,
      hookSlug: req.params.slug,
      rawPayload: body,
      dryRun,
      sendReply: async (replyText) => {
        const teamsInt = store.getRawAppIntegration('teams');
        if (teamsInt?.enabled && teamsInt.config.webhookUrl) {
          await messaging.sendTeamsMessage(replyText).catch(() => {});
        }
      },
    });

    const completed = result.runs[0] ? await executor.waitForCompletion(result.runs[0].id) : null;
    return {
      type: 'message',
      text: result.replyText ?? '',
      action: result.action,
      pendingCount: result.pendingCount ?? 0,
      run: completed,
    };
  });

  app.post<{ Params: { slug: string } }>('/api/hooks/slack/:slug', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    // Respond to Slack Events API URL verification challenge immediately.
    if (body.type === 'url_verification' && typeof body.challenge === 'string') {
      return reply.send({ challenge: body.challenge });
    }

    const match = store.findFlowByHookSlug('slack', req.params.slug);
    if (!match) {
      return reply.code(404).send({ error: `No Slack trigger registered for '${req.params.slug}'.` });
    }

    const slackEvent = (body.event ?? {}) as {
      user?: string;
      text?: string;
      channel?: string;
      ts?: string;
      thread_ts?: string;
      bot_id?: string;
    };
    if (slackEvent.bot_id) {
      return { ok: true, action: 'ignored' };
    }

    const channel = slackEvent.channel || (typeof body.channel_id === 'string' ? body.channel_id : 'slack');
    const user = slackEvent.user || (typeof body.user_id === 'string' ? body.user_id : typeof body.from === 'string' ? body.from : 'slack-user');
    const messageText = slackEvent.text || (typeof body.text === 'string' ? body.text : typeof body.message === 'string' ? body.message : '');
    const threadTs = slackEvent.thread_ts || slackEvent.ts;
    const dryRun = isDryRunRequest(req.headers);

    const result = await messaging.handleInboundChat({
      channel: 'slack',
      senderKey: `${channel}:${user}`,
      replyTarget: channel,
      messageText,
      hookSlug: req.params.slug,
      rawPayload: body,
      replyMeta: threadTs ? { threadTs } : undefined,
      dryRun,
      sendReply: async (replyText) => {
        await messaging.sendSlackMessage(channel, replyText, threadTs).catch(() => {});
      },
    });

    const completed = result.runs[0] ? await executor.waitForCompletion(result.runs[0].id) : null;
    return {
      action: result.action,
      replyText: result.replyText ?? null,
      text: result.replyText ?? '',
      pendingCount: result.pendingCount ?? 0,
      run: completed,
    };
  });

  app.post<{ Params: { slug: string } }>('/api/hooks/email/:slug', async (req, reply) => {
    const match = store.findFlowByHookSlug('email', req.params.slug);
    if (!match) {
      return reply.code(404).send({ error: `No Email trigger registered for '${req.params.slug}'.` });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const dryRun = isDryRunRequest(req.headers);

    const runs = messaging.handleInboundEmail({
      hookSlug: req.params.slug,
      from: typeof body.from === 'string' ? body.from : '',
      to: typeof body.to === 'string' ? body.to : '',
      subject: typeof body.subject === 'string' ? body.subject : '',
      body:
        typeof body.body === 'string'
          ? body.body
          : typeof body.text === 'string'
            ? body.text
            : '',
      dryRun,
    });

    const completed = runs[0] ? await executor.waitForCompletion(runs[0].id) : null;
    return { matched: runs.length > 0, count: runs.length, run: completed };
  });

  // Block library endpoints (MCP, Agents, Skills, Rules, Prompts, Triggers)
  app.get<{ Querystring: { category?: string } }>('/api/library', async (req) => ({
    items: store.listLibraryItems(req.query.category),
  }));

  app.post('/api/library', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot add library blocks.' });
    }
    const schema = z.object({
      category: z.enum(['mcp', 'agents', 'skills', 'rules', 'prompts', 'triggers']),
      source: z.enum(['prebuilt', 'custom']).default('custom'),
      kind: z.enum(['trigger', 'agent', 'mcp', 'skill', 'rule', 'prompt', 'output']),
      shape: z.enum(['circle', 'card', 'square']).optional(),
      label: z.string().min(1),
      subtitle: z.string().optional().default(''),
      shortCode: z.string().optional(),
      glyph: z.string().min(1),
      fullText: z.string().optional(),
      systemPrompt: z.string().optional(),
      format: z.enum(['text', 'markdown']).optional(),
      sourceUrl: z.string().optional(),
      mcpConfig: flowNodeSchema.shape.mcpConfig,
      triggerConfig: flowNodeSchema.shape.triggerConfig,
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid library item' });
    }
    const item = store.createLibraryItem(parsed.data);
    return reply.code(201).send({ item });
  });

  app.delete<{ Params: { id: string } }>('/api/library/:id', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot delete library blocks.' });
    }
    const deleted = store.deleteLibraryItem(req.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Library item not found' });
    return { deleted: true };
  });

  app.post('/api/mcp/test', async (req, reply) => {
    const parsed = flowNodeSchema.shape.mcpConfig.safeParse(req.body);
    if (!parsed.success || !parsed.data) {
      return reply.code(400).send({ error: 'Invalid MCP config' });
    }
    try {
      const effectiveConfig = store.resolveEffectiveMcpConfig(parsed.data);
      if (effectiveConfig.transport === 'whatsapp') {
        const waSnap = whatsapp.getSnapshot();
        const waInt = store.getRawAppIntegration('whatsapp');
        const cloudReady =
          waInt?.config.mode === 'cloud_api' &&
          Boolean(waInt.config.phoneNumberId && waInt.secrets.accessToken);
        if (waSnap.status !== 'connected' && !cloudReady) {
          return reply.code(400).send({
            ok: false,
            error: 'WhatsApp is not connected yet. Pair your WhatsApp number in Connections -> Channels & Apps.',
          });
        }
        return {
          ok: true,
          output: `WhatsApp Connector verified (${
            waSnap.phoneNumber ? `+${waSnap.phoneNumber}` : 'Cloud API'
          }).`,
          toolsDiscovered: [...WHATSAPP_CONNECTOR_TOOLS],
        };
      }
      const result = await executeMcpBlock(effectiveConfig, '', false);
      return { ok: true, ...result };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // List uploaded or generated workflow assets for reuse in Studio's Attachments drawer.
  app.get('/api/assets', async () => ({
    assets: store.listAssets(),
  }));

  // Upload input attachments (images, videos, audio, generic files) onto local Kinatik asset storage.
  app.post('/api/assets', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot upload workflow assets.' });
    }
    const schema = z.object({
      name: z.string().min(1),
      mimeType: z.string().optional(),
      // Allow empty string so 0-byte text/stub files upload without failing validation.
      dataBase64: z.string(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid asset upload payload' });
    }
    try {
      const asset = saveAssetFromBase64(parsed.data);
      store.saveAsset(asset);
      return reply.code(201).send({ asset });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Download a stored FlowAsset (used both by Studio output download prompts and run logs).
  app.get<{ Params: { id: string } }>('/api/assets/:id/download', async (req, reply) => {
    const asset = store.getAsset(req.params.id);
    if (!asset || !fs.existsSync(asset.localPath)) {
      return reply.code(404).send({ error: 'Asset not found or removed from disk.' });
    }
    const safeName = path.basename(asset.name).replace(/["\r\n]/g, '_');
    const data = fs.readFileSync(asset.localPath);
    return reply
      .header('Content-Type', asset.mimeType || 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${safeName}"`)
      .send(data);
  });

  // Import a Markdown (.md) Skill directly from a GitHub URL (supports private repos via GitHub MCP token or gh CLI).
  app.post('/api/skills/import-github', async (req, reply) => {
    const schema = z.object({
      url: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'A GitHub Markdown URL is required.' });
    }
    try {
      const { owner, repo, ref, filePath, rawUrl } = parseGitHubMarkdownUrl(parsed.data.url);

      // Reuse any stored GitHub PAT from Connections -> MCP Servers so private repository URLs work seamlessly.
      let githubToken = '';
      for (const conn of store.listMcpConnections(false)) {
        if (!conn.name.toLowerCase().includes('github')) continue;
        const rawConn = store.getRawMcpConnection(conn.id);
        githubToken =
          rawConn?.config.env?.GITHUB_PERSONAL_ACCESS_TOKEN ||
          rawConn?.config.env?.GITHUB_TOKEN ||
          (rawConn?.config.headers?.Authorization?.replace(/^Bearer\s+/i, '') ?? '') ||
          '';
        if (githubToken) break;
      }

      let markdownText = '';
      const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}?ref=${encodeURIComponent(ref)}`;
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github.raw+json',
        'User-Agent': 'kinatik-studio',
      };
      if (githubToken) {
        headers.Authorization = `Bearer ${githubToken}`;
      }

      const apiRes = await fetch(apiUrl, { headers });
      if (apiRes.ok) {
        markdownText = await apiRes.text();
      } else {
        const rawRes = await fetch(rawUrl, githubToken ? { headers: { Authorization: `Bearer ${githubToken}` } } : undefined);
        if (rawRes.ok) {
          markdownText = await rawRes.text();
        } else {
          // Final fallback: local authenticated GitHub CLI (`gh`), if available, for private enterprise repos.
          try {
            const execFileAsync = promisify(execFile);
            const { stdout } = await execFileAsync(
              'gh',
              ['api', `repos/${owner}/${repo}/contents/${filePath}?ref=${ref}`, '-H', 'Accept: application/vnd.github.raw+json'],
              { timeout: 15_000 }
            );
            markdownText = stdout;
          } catch {
            throw new Error(
              `Could not fetch '${filePath}' from GitHub (HTTP ${apiRes.status}). Verify the URL or add a GitHub token in Connections -> GitHub.`
            );
          }
        }
      }

      const skill = parseMarkdownSkill(markdownText, path.posix.basename(filePath));
      return {
        parsed: {
          ...skill,
          format: 'markdown' as const,
          sourceUrl: parsed.data.url.trim(),
        },
      };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Account Settings: AI Providers, API Keys, Workspace Users & Roles, Theme
  app.get('/api/settings', async () => ({
    providers: store.listProviders(false),
    apiKeys: store.listApiKeys(),
    users: store.listUsers(),
    activeUserId: store.getSetting('active_user_id') ?? store.listUsers()[0]?.id ?? null,
    theme: store.getSetting('theme') ?? 'dark',
  }));

  app.get<{ Params: { id: string } }>('/api/providers/:id', async (req, reply) => {
    if (!isAdmin(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Only Admin users can inspect full provider credentials.' });
    }
    const provider = store.getRawProvider(req.params.id);
    if (!provider) return reply.code(404).send({ error: 'Provider not found' });
    return { provider };
  });

  app.put('/api/settings/preferences', async (req, reply) => {
    const body = (req.body ?? {}) as { activeUserId?: string; theme?: 'dark' | 'light' };
    if (body.activeUserId) {
      const sessionUser = getSessionUser(req.headers);
      if (sessionUser && sessionUser.role !== 'admin' && body.activeUserId !== sessionUser.id) {
        return reply.code(403).send({ error: 'Only Admin users can switch workspace role previews.' });
      }
      store.setSetting('active_user_id', body.activeUserId);
    }
    if (body.theme === 'dark' || body.theme === 'light') store.setSetting('theme', body.theme);
    return {
      activeUserId: store.getSetting('active_user_id'),
      theme: store.getSetting('theme') ?? 'dark',
    };
  });

  app.post('/api/providers', async (req, reply) => {
    if (!isAdmin(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Only Admin users can modify AI providers.' });
    }
    const schema = z.object({
      id: z.string().optional(),
      name: z.string().min(1),
      kind: z.enum(['openai', 'anthropic', 'gemini', 'ollama', 'openrouter', 'custom']),
      baseUrl: z.string().min(1),
      model: z.string().min(1),
      apiKey: z.string().optional(),
      cloneKeyFromProviderId: z.string().optional(),
      isDefault: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid provider payload' });
    const provider = store.upsertProvider(parsed.data);
    return { provider };
  });

  /**
   * Test an unsaved model/provider configuration directly before persisting it.
   * Reuses stored API keys when `providerId` or `cloneKeyFromProviderId` is supplied with a blank key.
   */
  app.post('/api/providers/test', async (req, reply) => {
    const schema = z.object({
      providerId: z.string().optional(),
      cloneKeyFromProviderId: z.string().optional(),
      name: z.string().optional(),
      kind: z.enum(['openai', 'anthropic', 'gemini', 'ollama', 'openrouter', 'custom']),
      baseUrl: z.string().min(1),
      model: z.string().min(1),
      apiKey: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: 'Provider kind, Base URL, and Model ID are required to test.' });
    }
    const existing = parsed.data.providerId ? store.getRawProvider(parsed.data.providerId) : null;
    const cloned = parsed.data.cloneKeyFromProviderId
      ? store.getRawProvider(parsed.data.cloneKeyFromProviderId)
      : null;
    const apiKey =
      parsed.data.apiKey?.trim() && !parsed.data.apiKey.includes('••••')
        ? parsed.data.apiKey.trim()
        : (existing?.apiKey || cloned?.apiKey || '');

    try {
      const res = await invokeLlm({
        provider: {
          id: existing?.id || 'draft_test',
          name: parsed.data.name?.trim() || parsed.data.model,
          kind: parsed.data.kind,
          baseUrl: parsed.data.baseUrl.trim(),
          model: parsed.data.model.trim(),
          apiKey,
          isDefault: false,
          createdAt: new Date().toISOString(),
        },
        systemPrompt: 'Reply with OK only.',
        userPrompt: 'ping',
      });
      return { ok: true, reply: res.text.slice(0, 120), model: res.model };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Params: { id: string } }>('/api/providers/:id/test', async (req, reply) => {
    const provider = store.getRawProvider(req.params.id);
    if (!provider) return reply.code(404).send({ error: 'Provider not found' });
    try {
      const res = await invokeLlm({
        provider,
        systemPrompt: 'Reply with OK only.',
        userPrompt: 'ping',
      });
      return { ok: true, reply: res.text.slice(0, 120), model: res.model };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/providers/models', async (req, reply) => {
    const body = (req.body ?? {}) as {
      providerId?: string;
      cloneKeyFromProviderId?: string;
      kind?: 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'openrouter' | 'custom';
      baseUrl?: string;
      apiKey?: string;
    };
    const existing = body.providerId ? store.getRawProvider(body.providerId) : null;
    const cloned = body.cloneKeyFromProviderId ? store.getRawProvider(body.cloneKeyFromProviderId) : null;
    const kind = body.kind || existing?.kind || cloned?.kind || 'custom';
    const baseUrl = (body.baseUrl || existing?.baseUrl || cloned?.baseUrl || '').trim();
    const apiKey = (body.apiKey?.trim() || existing?.apiKey || cloned?.apiKey || '').trim();
    if (!baseUrl) {
      return reply.code(400).send({ error: 'Base URL is required to fetch models.' });
    }
    try {
      const models = await fetchProviderModels({ kind, baseUrl, apiKey });
      return { models };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete<{ Params: { id: string } }>('/api/providers/:id', async (req, reply) => {
    if (!isAdmin(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Only Admin users can delete providers.' });
    }
    const deleted = store.deleteProvider(req.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Provider not found' });
    return { deleted: true };
  });

  app.post('/api/api-keys', async (req, reply) => {
    if (!isAdmin(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Only Admin users can create API keys.' });
    }
    const body = (req.body ?? {}) as { name?: string };
    const created = store.createApiKey(body.name?.trim() || 'Local Key');
    return reply.code(201).send(created);
  });

  app.delete<{ Params: { id: string } }>('/api/api-keys/:id', async (req, reply) => {
    if (!isAdmin(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Only Admin users can revoke API keys.' });
    }
    const deleted = store.deleteApiKey(req.params.id);
    if (!deleted) return reply.code(404).send({ error: 'API key not found' });
    return { deleted: true };
  });

  app.post('/api/users', async (req, reply) => {
    if (!isAdmin(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Only Admin users can manage workspace users.' });
    }
    const schema = z.object({
      name: z.string().trim().min(1, 'Name is required'),
      email: z.string().trim().min(3, 'Email is required'),
      role: z.enum(['admin', 'editor', 'readonly']),
      password: z.string().min(6, 'Password must be at least 6 characters').optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid user payload' });
    }
    try {
      const user = store.createUser(parsed.data);
      return reply.code(201).send({ user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = msg.toLowerCase().includes('already exists') ? 409 : 400;
      return reply.code(code).send({ error: msg });
    }
  });

  app.patch<{ Params: { id: string } }>('/api/users/:id', async (req, reply) => {
    if (!isAdmin(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Only Admin users can change roles.' });
    }
    const body = (req.body ?? {}) as { role?: 'admin' | 'editor' | 'readonly' };
    if (!body.role) return reply.code(400).send({ error: 'Role is required' });
    const existing = store.getUserById(req.params.id);
    if (!existing) return reply.code(404).send({ error: 'User not found' });
    if (existing.role === 'admin' && body.role !== 'admin') {
      const adminCount = store.listUsers().filter((u) => u.role === 'admin').length;
      if (adminCount <= 1) {
        return reply.code(400).send({ error: 'At least one Admin account is required.' });
      }
    }
    const user = store.updateUserRole(req.params.id, body.role);
    if (!user) return reply.code(404).send({ error: 'User not found' });
    return { user };
  });

  app.patch<{ Params: { id: string } }>('/api/users/:id/password', async (req, reply) => {
    if (!isAdmin(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Only Admin users can change account passwords.' });
    }
    const schema = z.object({
      password: z.string().min(6, 'Password must be at least 6 characters'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid password payload' });
    }
    const user = store.updateUserPassword(req.params.id, parsed.data.password);
    if (!user) return reply.code(404).send({ error: 'User not found' });
    return { ok: true, user };
  });

  app.delete<{ Params: { id: string } }>('/api/users/:id', async (req, reply) => {
    if (!isAdmin(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Only Admin users can remove users.' });
    }
    const existing = store.getUserById(req.params.id);
    if (!existing) return reply.code(404).send({ error: 'User not found' });
    if (existing.role === 'admin') {
      const adminCount = store.listUsers().filter((u) => u.role === 'admin').length;
      if (adminCount <= 1) {
        return reply.code(400).send({ error: 'Cannot remove the last Admin account.' });
      }
    }
    const deleted = store.deleteUser(req.params.id);
    if (!deleted) return reply.code(404).send({ error: 'User not found' });
    return { deleted: true };
  });

  // Dedicated Connections Page APIs: IDE-style mcpServers JSON, 1-click Marketplace install, and App Integrations
  const buildMcpConfigJson = (connections: ReturnType<typeof store.listMcpConnections>) => {
    const mcpServers: Record<string, Record<string, unknown>> = {};
    for (const c of connections) {
      if (c.config.transport === 'http') {
        mcpServers[c.name] = {
          url: c.config.url,
          ...(c.config.headers ? { headers: c.config.headers } : {}),
        };
      } else {
        mcpServers[c.name] = {
          command: c.config.command,
          ...(c.config.args?.length ? { args: c.config.args } : {}),
          ...(c.config.env ? { env: c.config.env } : {}),
        };
      }
    }
    return JSON.stringify({ mcpServers }, null, 2);
  };

  /**
   * Persist an MCP server configuration and optionally probe its tools live,
   * syncing connected tools directly into the Studio block library.
   */
  const upsertAndTestMcpServer = async (name: string, config: McpBlockConfig, testOnSave: boolean) => {
    // Save first so masked secrets are preserved before attempting live connection.
    let record = store.upsertMcpConnection({
      name,
      config,
      status: 'disconnected',
      tools: [],
    });

    if (testOnSave) {
      const rawConn = store.getRawMcpConnection(record.id)!;
      try {
        const res = await executeMcpBlock(rawConn.config, '', false);
        record = store.upsertMcpConnection({
          id: record.id,
          name,
          config: rawConn.config,
          status: 'connected',
          tools: res.toolsDiscovered,
        });
      } catch (err) {
        record = store.upsertMcpConnection({
          id: record.id,
          name,
          config: rawConn.config,
          status: 'error',
          tools: [],
          lastError: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return record;
  };

  app.get('/api/connections/mcp', async () => {
    const connections = store.listMcpConnections(false);
    return { connections, configJson: buildMcpConfigJson(connections) };
  });

  app.post('/api/connections/mcp/install', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot install MCP connectors.' });
    }
    const schema = z.object({
      name: z.string().min(1),
      config: flowNodeSchema.shape.mcpConfig.unwrap(),
      testOnSave: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid MCP connector config.' });
    }
    const connection = await upsertAndTestMcpServer(parsed.data.name.trim(), parsed.data.config, parsed.data.testOnSave);
    const connections = store.listMcpConnections(false);
    return { connection, connections, configJson: buildMcpConfigJson(connections) };
  });

  app.post('/api/connections/mcp/sync', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot configure MCP connections.' });
    }
    const body = (req.body ?? {}) as { configJson?: string; testOnSave?: boolean };
    let parsedJson: { mcpServers?: Record<string, Record<string, unknown>> };
    try {
      parsedJson = JSON.parse(body.configJson || '{}') as { mcpServers?: Record<string, Record<string, unknown>> };
    } catch {
      return reply.code(400).send({ error: 'Invalid JSON syntax in mcpServers configuration.' });
    }

    const servers = parsedJson.mcpServers;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
      return reply.code(400).send({ error: 'JSON must contain an "mcpServers" object (IDE format).' });
    }

    const results = [];
    for (const [name, rawDef] of Object.entries(servers)) {
      if (!rawDef || typeof rawDef !== 'object') continue;
      const url = typeof rawDef.url === 'string' ? rawDef.url : typeof rawDef.serverUrl === 'string' ? rawDef.serverUrl : undefined;
      const command = typeof rawDef.command === 'string' ? rawDef.command : undefined;

      const config: McpBlockConfig = url
        ? {
            transport: 'http',
            url,
            headers:
              rawDef.headers && typeof rawDef.headers === 'object'
                ? (rawDef.headers as Record<string, string>)
                : undefined,
          }
        : {
            transport: 'stdio',
            command: command || 'npx',
            args: Array.isArray(rawDef.args) ? rawDef.args.map(String) : [],
            env:
              rawDef.env && typeof rawDef.env === 'object'
                ? (rawDef.env as Record<string, string>)
                : undefined,
          };

      const record = await upsertAndTestMcpServer(name, config, body.testOnSave !== false);
      results.push(record);
    }

    const connections = store.listMcpConnections(false);
    return { connections, synced: results, configJson: buildMcpConfigJson(connections) };
  });

  app.post<{ Params: { id: string } }>('/api/connections/mcp/:id/test', async (req, reply) => {
    const rawConn = store.getRawMcpConnection(req.params.id);
    if (!rawConn) return reply.code(404).send({ error: 'MCP connection not found' });
    try {
      const res = await executeMcpBlock(rawConn.config, '', false);
      const updated = store.upsertMcpConnection({
        id: rawConn.id,
        name: rawConn.name,
        config: rawConn.config,
        status: 'connected',
        tools: res.toolsDiscovered,
      });
      return { ok: true, connection: updated };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const updated = store.upsertMcpConnection({
        id: rawConn.id,
        name: rawConn.name,
        config: rawConn.config,
        status: 'error',
        tools: [],
        lastError: message,
      });
      return reply.code(400).send({ ok: false, error: message, connection: updated });
    }
  });

  app.patch<{ Params: { id: string } }>('/api/connections/mcp/:id/tools', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot edit MCP tool permissions.' });
    }
    const schema = z.object({
      enabledTools: z.array(z.string()).nullable(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'enabledTools must be an array of tool names or null.' });
    }
    const updated = store.updateMcpEnabledTools(req.params.id, parsed.data.enabledTools);
    if (!updated) return reply.code(404).send({ error: 'MCP connection not found' });
    const connections = store.listMcpConnections(false);
    return { connection: updated, connections };
  });

  app.delete<{ Params: { id: string } }>('/api/connections/mcp/:id', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot delete MCP connections.' });
    }
    const deleted = store.deleteMcpConnection(req.params.id);
    if (!deleted) return reply.code(404).send({ error: 'MCP connection not found' });
    return { deleted: true };
  });

  app.get('/api/connections/apps', async (req) => ({
    integrations: store.listAppIntegrations(isAdmin(getRequestUserId(req.headers))),
    listeners: messaging.getListenerStatuses(),
  }));

  app.put<{ Params: { kind: AppIntegrationKind } }>('/api/connections/apps/:kind', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot edit app connections.' });
    }
    const body = (req.body ?? {}) as {
      name?: string;
      enabled?: boolean;
      config?: Record<string, string>;
      secrets?: Record<string, string>;
    };
    const saved = store.upsertAppIntegration({
      kind: req.params.kind,
      name: body.name || req.params.kind,
      enabled: Boolean(body.enabled),
      config: body.config ?? {},
      secrets: body.secrets,
    });
    await messaging.reloadListeners();
    return { integration: saved, listeners: messaging.getListenerStatuses() };
  });

  app.post<{ Params: { kind: AppIntegrationKind } }>('/api/connections/apps/:kind/test', async (req, reply) => {
    const raw = store.getRawAppIntegration(req.params.kind);
    if (!raw) {
      return reply.code(404).send({ ok: false, error: 'Save integration settings first before testing.' });
    }
    const now = new Date().toISOString();
    try {
      if (raw.kind === 'email') {
        if (!raw.config.host && !raw.config.imapHost) {
          throw new Error('SMTP host or IMAP host is required.');
        }
        try {
          if (raw.config.host) {
            const smtpAuth = await resolveSmtpAuthConfig(store, raw);
            const transporter = nodemailer.createTransport({
              host: raw.config.host,
              port: Number(raw.config.port || 587),
              secure: raw.config.secure === 'true',
              auth: smtpAuth,
            });
            await transporter.verify();
          }
          if (raw.config.imapHost) {
            const imapAuth = await resolveImapAuthConfig(store, raw);
            if (!imapAuth) {
              throw new Error('IMAP username and credential/OAuth token are required.');
            }
            const client = new ImapFlow({
              host: raw.config.imapHost,
              port: Number(raw.config.imapPort || 993),
              secure: raw.config.imapSecure !== 'false',
              auth: imapAuth,
              logger: false,
            });
            await client.connect();
            await client.logout();
          }
        } catch (emailErr) {
          throw new Error(formatFriendlyEmailAuthError(emailErr, raw.config.host || raw.config.imapHost));
        }
      } else if (raw.kind === 'whatsapp') {
        if (raw.config.mode === 'cloud_api') {
          if (!raw.config.phoneNumberId || !raw.secrets.accessToken) {
            throw new Error('Phone Number ID and Access Token are required for Meta Cloud API.');
          }
          const resp = await fetch(`https://graph.facebook.com/v20.0/${raw.config.phoneNumberId}`, {
            headers: { Authorization: `Bearer ${raw.secrets.accessToken}` },
          });
          if (!resp.ok) throw new Error(`WhatsApp Cloud API returned HTTP ${resp.status}`);
        }
      } else if (raw.kind === 'teams') {
        if (!raw.config.webhookUrl) throw new Error('Teams Webhook URL is required.');
        const resp = await fetch(raw.config.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildTeamsWebhookPayload(raw.config.webhookUrl, 'Kinatik Teams connection verified.')),
        });
        if (!resp.ok) {
          const errBody = await resp.text().catch(() => '');
          throw new Error(`Webhook returned HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 160)}` : ''}`);
        }
      } else if (raw.kind === 'slack') {
        const appToken = raw.secrets.appToken?.trim() || '';
        const botToken = raw.secrets.botToken?.trim() || '';
        const defaultChannel = raw.config.defaultChannel?.trim() || '';
        const webhookUrl = raw.config.webhookUrl?.trim() || '';

        if (appToken && !appToken.startsWith('xapp-')) {
          throw new Error(
            'App-Level Token must start with "xapp-" (it looks like you entered an App ID instead of an App-Level Token from Basic Information -> App-Level Tokens with connections:write).'
          );
        }
        if (botToken && !botToken.startsWith('xoxb-')) {
          throw new Error(
            'Bot Token must start with "xoxb-" (it looks like you entered a Bot ID instead of a Bot User OAuth Token from OAuth & Permissions).'
          );
        }

        if (botToken) {
          const authResp = await fetch('https://slack.com/api/auth.test', {
            method: 'POST',
            headers: { Authorization: `Bearer ${botToken}` },
          });
          const authData = (await authResp.json()) as {
            ok?: boolean;
            error?: string;
            user?: string;
            user_id?: string;
          };
          if (!authResp.ok || !authData.ok) {
            throw new Error(authData.error || `Slack auth.test failed (${authResp.status})`);
          }

          const scopesRaw = authResp.headers.get('x-oauth-scopes') || '';
          const scopes = new Set(
            scopesRaw
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          );
          if (scopes.size > 0 && !scopes.has('chat:write')) {
            throw new Error('Slack Bot Token is missing required "chat:write" scope (add it in OAuth & Permissions and reinstall the app).');
          }

          // Verify Socket Mode App-Level Token when not operating webhook-only.
          if (raw.config.mode !== 'webhook_only') {
            if (!appToken) {
              throw new Error('Slack App-Level Token (xapp-... with connections:write) is required for Socket Mode.');
            }
            const sockResp = await fetch('https://slack.com/api/apps.connections.open', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${appToken}`,
                'Content-Type': 'application/x-www-form-urlencoded',
              },
            });
            const sockData = (await sockResp.json()) as { ok?: boolean; error?: string };
            if (!sockResp.ok || !sockData.ok) {
              throw new Error(
                `Slack Socket Mode token failed (${sockData.error || sockResp.status}). Verify Socket Mode is enabled and token has connections:write scope.`
              );
            }
          }

          // Verify bot membership in the target Slack channel; attempt auto-join when permitted, otherwise instruct /invite.
          if (defaultChannel) {
            let histResp = await fetch(
              `https://slack.com/api/conversations.history?channel=${encodeURIComponent(defaultChannel)}&limit=1`,
              { headers: { Authorization: `Bearer ${botToken}` } }
            );
            let histData = (await histResp.json()) as { ok?: boolean; error?: string; needed?: string };

            if (!histData.ok && histData.error === 'not_in_channel') {
              const joinResp = await fetch('https://slack.com/api/conversations.join', {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${botToken}`,
                  'Content-Type': 'application/json; charset=utf-8',
                },
                body: JSON.stringify({ channel: defaultChannel }),
              });
              const joinData = (await joinResp.json()) as { ok?: boolean; error?: string };
              if (joinData.ok) {
                histResp = await fetch(
                  `https://slack.com/api/conversations.history?channel=${encodeURIComponent(defaultChannel)}&limit=1`,
                  { headers: { Authorization: `Bearer ${botToken}` } }
                );
                histData = (await histResp.json()) as { ok?: boolean; error?: string; needed?: string };
              }
            }

            if (!histResp.ok || !histData.ok) {
              const botHandle = authData.user ? `@${authData.user}` : 'your Slack bot';
              if (histData.error === 'not_in_channel') {
                throw new Error(
                  `Slack bot (${botHandle}) is not in channel ${defaultChannel} (not_in_channel). Open that channel in Slack and type /invite ${botHandle}, then confirm Event Subscriptions includes message.channels & app_mention.`
                );
              }
              if (histData.error === 'channel_not_found') {
                throw new Error(
                  `Slack channel "${defaultChannel}" was not found or is a private channel without bot membership. Open the channel, run /invite ${botHandle}, and copy its Channel ID (e.g. C0...).`
                );
              }
              if (histData.error === 'missing_scope') {
                throw new Error(
                  `Slack channel access missing scope (${histData.needed || 'channels:history / groups:history'}). Add it in OAuth & Permissions and reinstall the Slack app.`
                );
              }
              throw new Error(histData.error || `Slack channel check failed (${histResp.status})`);
            }
          }
        } else if (webhookUrl) {
          const resp = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: 'Kinatik Slack connection verified.' }),
          });
          if (!resp.ok) throw new Error(`Webhook returned HTTP ${resp.status}`);
        } else {
          throw new Error('Provide Slack App Token (xapp-...) + Bot Token (xoxb-...) or Incoming Webhook URL.');
        }
      }

      const updated = store.upsertAppIntegration({
        kind: raw.kind,
        name: raw.name,
        enabled: true,
        config: raw.config,
        status: 'connected',
        lastTestedAt: now,
        lastError: '',
      });
      await messaging.reloadListeners();
      return { ok: true, integration: updated, listeners: messaging.getListenerStatuses() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const updated = store.upsertAppIntegration({
        kind: raw.kind,
        name: raw.name,
        enabled: raw.enabled,
        config: raw.config,
        status: 'error',
        lastTestedAt: now,
        lastError: message,
      });
      return reply.code(400).send({ ok: false, error: message, integration: updated });
    }
  });

  app.get('/api/oauth/email/status', async () => {
    const googleConfig = resolveEmailOAuthCredentials(store, 'google');
    const microsoftConfig = resolveEmailOAuthCredentials(store, 'microsoft');
    return {
      googleConfigured: Boolean(googleConfig.clientId),
      microsoftConfigured: Boolean(microsoftConfig.clientId),
    };
  });

  app.post<{ Params: { provider: string } }>('/api/oauth/email/:provider/start', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot authenticate email integrations.' });
    }
    const provider = req.params.provider === 'google' || req.params.provider === 'microsoft'
      ? (req.params.provider as EmailOAuthProvider)
      : null;
    if (!provider) {
      return reply.code(400).send({ error: 'Unsupported OAuth email provider.' });
    }

    const body = (req.body ?? {}) as { clientId?: string; clientSecret?: string; emailHint?: string };
    const existing = store.getRawAppIntegration('email');
    if (body.clientId?.trim() || body.clientSecret?.trim()) {
      const cfgPatch: Record<string, string> =
        provider === 'google'
          ? { googleClientId: body.clientId?.trim() ?? existing?.config.googleClientId ?? '' }
          : { microsoftClientId: body.clientId?.trim() ?? existing?.config.microsoftClientId ?? '' };
      const secPatch: Record<string, string> | undefined = body.clientSecret?.trim()
        ? provider === 'google'
          ? { googleClientSecret: body.clientSecret.trim() }
          : { microsoftClientSecret: body.clientSecret.trim() }
        : undefined;
      store.upsertAppIntegration({
        kind: 'email',
        name: existing?.name || 'Email (SMTP / IMAP)',
        enabled: existing?.enabled ?? false,
        config: { ...(existing?.config ?? {}), ...cfgPatch },
        secrets: secPatch,
        status: existing?.status ?? 'unconfigured',
        lastTestedAt: existing?.lastTestedAt ?? null,
        lastError: existing?.lastError,
      });
    }

    const creds = resolveEmailOAuthCredentials(store, provider);
    const originHost = req.headers.host || '127.0.0.1:4180';
    const proto = (req.headers['x-forwarded-proto'] as string | undefined) || req.protocol || 'http';
    const redirectUri = `${proto}://${originHost}/api/oauth/email/${provider}/callback`;

    try {
      const started = emailOAuth.startBrowserFlow({
        provider,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        redirectUri,
        emailHint: body.emailHint,
      });
      return { ok: true, authUrl: started.authUrl, redirectUri };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : String(err), redirectUri });
    }
  });

  app.get<{ Params: { provider: string } }>('/api/oauth/email/:provider/callback', async (req, reply) => {
    const oauthQuery = req.query as { code?: string; state?: string; error?: string; error_description?: string };
    const providerLabel = req.params.provider === 'google' ? 'Google' : 'Microsoft';
    const renderHtml = (ok: boolean, message: string, email?: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Kinatik Email Sign-In</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#0a0b10;color:#e5e7eb;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.card{max-width:420px;padding:24px;border-radius:16px;background:#12141d;border:1px solid rgba(255,255,255,0.1);text-align:center}
h2{margin:0 0 8px;font-size:18px;color:${ok ? '#34d399' : '#fb7185'}}p{margin:0;font-size:13px;color:#9ca3af;line-height:1.5}</style></head>
<body><div class="card"><h2>${ok ? `${providerLabel} Email Connected` : `${providerLabel} Sign-In Failed`}</h2><p>${message.replace(/[<>&]/g, '')}</p></div>
<script>
try { window.opener && window.opener.postMessage(${JSON.stringify({ type: 'kinatik_email_oauth', ok, provider: req.params.provider, email: email || '', error: ok ? '' : message })}, '*'); } catch(e){}
if (${ok ? 'true' : 'false'}) { setTimeout(function(){ window.close(); }, 900); }
</script></body></html>`;

    if (oauthQuery.error || !oauthQuery.code || !oauthQuery.state) {
      const msg = oauthQuery.error_description || oauthQuery.error || 'Missing authorization code from provider.';
      return reply.type('text/html').code(400).send(renderHtml(false, msg));
    }

    try {
      const res = await emailOAuth.handleCallback(store, oauthQuery.state, oauthQuery.code);
      await messaging.reloadListeners();
      return reply.type('text/html').send(renderHtml(true, `Connected ${res.email}. You can return to Kinatik.`, res.email));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.type('text/html').code(400).send(renderHtml(false, msg));
    }
  });

  app.post('/api/oauth/email/microsoft/device-start', async (req, reply) => {
    if (!canEdit(getRequestUserId(req.headers))) {
      return reply.code(403).send({ error: 'Readonly users cannot authenticate email integrations.' });
    }
    const body = (req.body ?? {}) as { clientId?: string };
    const existing = store.getRawAppIntegration('email');
    if (body.clientId?.trim()) {
      store.upsertAppIntegration({
        kind: 'email',
        name: existing?.name || 'Email (SMTP / IMAP)',
        enabled: existing?.enabled ?? false,
        config: { ...(existing?.config ?? {}), microsoftClientId: body.clientId.trim() },
        status: existing?.status ?? 'unconfigured',
        lastTestedAt: existing?.lastTestedAt ?? null,
        lastError: existing?.lastError,
      });
    }
    const creds = resolveEmailOAuthCredentials(store, 'microsoft');
    try {
      const session = await emailOAuth.startMicrosoftDeviceCode(creds.clientId);
      return { ok: true, ...session };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/oauth/email/microsoft/device-poll', async (req, reply) => {
    const body = (req.body ?? {}) as { deviceCode?: string };
    if (!body.deviceCode) {
      return reply.code(400).send({ error: 'deviceCode is required.' });
    }
    try {
      const res = await emailOAuth.pollMicrosoftDeviceCode(store, body.deviceCode);
      if (res.status === 'connected') {
        await messaging.reloadListeners();
      }
      return res;
    } catch (err) {
      return reply.code(400).send({ status: 'error', error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/connections/whatsapp/status', async () => whatsapp.getSnapshot());

  app.post('/api/connections/whatsapp/connect', async () => whatsapp.connect());

  app.post('/api/connections/whatsapp/disconnect', async (req) => {
    const body = (req.body ?? {}) as { logout?: boolean };
    return whatsapp.disconnect(Boolean(body.logout));
  });

  app.post('/api/connections/whatsapp/send', async (req, reply) => {
    const body = (req.body ?? {}) as { to?: string; message?: string };
    const waInt = store.getRawAppIntegration('whatsapp');
    const target = body.to?.trim() || whatsapp.getSnapshot().phoneNumber || waInt?.config.connectedPhone || '';
    if (!target || !body.message) {
      return reply.code(400).send({
        ok: false,
        error: target
          ? 'Message text is required.'
          : 'WhatsApp default number is not paired yet. Pair via QR first.',
      });
    }
    try {
      await whatsapp.sendMessage(target, body.message);
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Serve built Vite client in production / `kinatik start`
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const staticDir = opts.clientDistDir || path.resolve(__dirname, '../client');
  if (fs.existsSync(path.join(staticDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: staticDir,
      prefix: '/',
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'API route not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    await messaging.stopAll();
    await whatsapp.disconnect(false);
    scheduler.stopAll();
    store.close();
  });

  return { app, store, executor, scheduler, whatsapp, messaging };
}
