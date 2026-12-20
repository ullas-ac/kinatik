import { ImapFlow } from 'imapflow';
import {
  evaluateEmailRules,
  ExecutionRun,
  FlowNode,
  FlowRecord,
  TriggerConfig,
} from '../shared/types.js';
import { KinatikStore } from './db.js';
import { resolveImapAuthConfig } from './emailOAuth.js';
import { WorkflowExecutor } from './executor.js';

export type ChatChannel = 'whatsapp' | 'teams' | 'slack';

/**
 * Format an outbound Microsoft Teams webhook payload.
 * Power Automate / Teams Workflows triggers (`powerplatform.com` / `logic.azure.com`) expect an
 * Adaptive Card `attachments` envelope rather than legacy `{ text }`-only Connector JSON.
 */
export function buildTeamsWebhookPayload(url: string, text: string): Record<string, unknown> {
  const lower = url.toLowerCase();
  const isWorkflowsWebhook =
    lower.includes('powerplatform.com') || lower.includes('logic.azure.com') || lower.includes('powerautomate');
  if (!isWorkflowsWebhook) {
    return { text };
  }
  return {
    type: 'message',
    text,
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            {
              type: 'TextBlock',
              text,
              wrap: true,
            },
          ],
        },
      },
    ],
  };
}

export interface InboundEmailMessage {
  from: string;
  to: string;
  subject: string;
  body: string;
  messageId?: string;
}

export interface ChatDispatchResult {
  action: 'ignored' | 'awaiting_confirmation' | 'started' | 'cancelled' | 'reminded';
  replyText?: string;
  runs: ExecutionRun[];
  pendingCount?: number;
}

const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

/**
 * Evaluate whether an inbound chat message satisfies a WhatsApp, Teams, or Slack trigger filter.
 * Empty patterns default to matching any inbound message unless a sender filter rejects the sender.
 */
export function matchesChatTrigger(
  cfg: TriggerConfig | undefined,
  sender: string,
  messageText: string
): boolean {
  if (!cfg) return false;
  // WhatsApp triggers always listen on the user's connected default account without extra number filters.
  const senderFilter = cfg.type === 'whatsapp' ? '' : (cfg.senderFilter || cfg.whatsappPhone || '').trim();
  if (senderFilter) {
    const senderLower = sender.toLowerCase();
    const filterLower = senderFilter.toLowerCase();
    const filterDigits = senderFilter.replace(/[^\d]/g, '');
    const senderDigits = sender.replace(/[^\d]/g, '');
    const textMatches = senderLower.includes(filterLower);
    const digitMatches = filterDigits.length > 0 && senderDigits.includes(filterDigits);
    if (!textMatches && !digitMatches) return false;
  }

  const mode = cfg.messageMatchMode ?? 'any';
  const pattern = cfg.messagePattern?.trim() ?? '';
  if (mode === 'any' || !pattern) return true;

  const text = messageText.trim();
  const hay = text.toLowerCase();
  const needle = pattern.toLowerCase();
  // Normalize apostrophes and smart quotes so "It's time" cleanly matches "its time".
  const haySoft = hay.replace(/['’`]/g, '').replace(/\s+/g, ' ').trim();
  const needleSoft = needle.replace(/['’`]/g, '').replace(/\s+/g, ' ').trim();

  switch (mode) {
    case 'exact':
      return hay === needle || haySoft === needleSoft;
    case 'starts_with':
      return hay.startsWith(needle) || haySoft.startsWith(needleSoft);
    case 'regex':
      try {
        return new RegExp(pattern, 'i').test(text);
      } catch {
        return false;
      }
    case 'contains':
    default:
      return hay.includes(needle) || haySoft.includes(needleSoft);
  }
}

/**
 * Evaluate flexible user-defined Email trigger rules (`all` AND vs `any` OR).
 * Email triggers execute directly without a reply confirmation step.
 */
export function matchesEmailRules(cfg: TriggerConfig | undefined, email: InboundEmailMessage): boolean {
  return evaluateEmailRules(cfg, email);
}

/** Parse affirmative/negative confirmation replies for WhatsApp, Teams, and Slack. */
export function parseConfirmationDecision(text: string): 'yes' | 'no' | 'other' {
  const normalized = text.trim();
  if (/^(yes|y|confirm|confirmed|start|go|proceed|ok|okay|sure|yep|yeah)\b[!.]*$/i.test(normalized)) {
    return 'yes';
  }
  if (/^(no|n|cancel|abort|stop|nope|decline)\b[!.]*$/i.test(normalized)) {
    return 'no';
  }
  return 'other';
}

function channelDisplayName(channel: ChatChannel): string {
  switch (channel) {
    case 'whatsapp':
      return 'WhatsApp';
    case 'teams':
      return 'Teams';
    case 'slack':
      return 'Slack';
  }
}

/** Decode MIME quoted-printable text cleanly. */
function decodeQuotedPrintable(input: string): string {
  const unwrapped = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < unwrapped.length; i++) {
    if (unwrapped[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(unwrapped.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unwrapped.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unwrapped.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Extract plain text and envelope headers from an RFC-2822 / MIME raw email source buffer. */
export function parseSimpleRawEmail(
  source: Buffer,
  envelope: {
    messageId?: string;
    subject?: string;
    from?: Array<{ address?: string; name?: string }>;
    to?: Array<{ address?: string; name?: string }>;
  } | undefined
): InboundEmailMessage {
  const from =
    envelope?.from?.map((a) => a.address || a.name || '').filter(Boolean).join(', ') || '';
  const to =
    envelope?.to?.map((a) => a.address || a.name || '').filter(Boolean).join(', ') || '';
  const subject = envelope?.subject || '';

  const rawText = source.toString('utf8');
  // Check top-level or MIME text/plain part Content-Transfer-Encoding before stripping tags.
  const plainPartMatch = rawText.match(
    /Content-Type:\s*text\/plain[^\r\n]*(?:\r?\n[^\r\n]+)*?\r?\n\r?\n([\s\S]*?)(?:\r?\n--|$)/i
  );
  let bodySegment = plainPartMatch?.[1] ?? '';
  let encodingHeader = '';
  if (plainPartMatch) {
    const startIdx = rawText.indexOf(plainPartMatch[0]);
    encodingHeader = rawText.slice(startIdx, startIdx + Math.min(400, plainPartMatch[0].length));
  } else {
    const splitIdx = rawText.search(/\r?\n\r?\n/);
    encodingHeader = splitIdx >= 0 ? rawText.slice(0, splitIdx) : '';
    bodySegment = splitIdx >= 0 ? rawText.slice(splitIdx).trim() : rawText;
  }

  const cteMatch = encodingHeader.match(/Content-Transfer-Encoding:\s*([^\r\n;]+)/i);
  const cte = cteMatch?.[1]?.trim().toLowerCase();
  if (cte === 'base64') {
    try {
      bodySegment = Buffer.from(bodySegment.replace(/\s+/g, ''), 'base64').toString('utf8');
    } catch {
      // Fall back to raw segment if base64 decoding fails.
    }
  } else if (cte === 'quoted-printable') {
    bodySegment = decodeQuotedPrintable(bodySegment);
  }

  const body = bodySegment
    .replace(/--[^\r\n]+\r?\n(?:Content-[^\r\n]+\r\n)*/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 8000);

  return {
    from,
    to,
    subject,
    body,
    messageId: envelope?.messageId,
  };
}

/**
 * Extract plain inbound text from Slack `text` / `blocks` and strip leading `@Bot` mentions
 * so `@Bot run` matches `starts_with` and `exact` trigger filters identically to plain messages.
 */
export function normalizeSlackInboundText(text: string | undefined, blocks?: unknown): string {
  let raw = (text || '').trim();
  if (!raw && Array.isArray(blocks)) {
    const parts: string[] = [];
    for (const block of blocks as Array<{ elements?: Array<{ elements?: Array<{ text?: string }> }> }>) {
      for (const el of block.elements ?? []) {
        for (const leaf of el.elements ?? []) {
          if (typeof leaf.text === 'string' && leaf.text.trim()) parts.push(leaf.text.trim());
        }
      }
    }
    raw = parts.join(' ').trim();
  }
  return raw.replace(/^(?:<@[A-Z0-9]+>\s*)+/i, '').trim();
}

/**
 * Coordinates mandatory reply-YES confirmation handshakes for WhatsApp, Teams, and Slack,
 * flexible rule-based immediate execution for Email, Slack Socket Mode WebSocket listening,
 * and local IMAP email polling.
 */
export class MessagingCoordinator {
  private slackWs: WebSocket | null = null;
  private slackReconnectTimer: NodeJS.Timeout | null = null;
  private slackStatus: 'disconnected' | 'connecting' | 'connected' | 'error' = 'disconnected';
  private slackError: string | null = null;
  private slackBotUserId: string | null = null;
  private slackLastEventAt: string | null = null;
  private slackLastEventPreview: string | null = null;
  private readonly seenSlackEventKeys = new Set<string>();

  private emailPollTimer: NodeJS.Timeout | null = null;
  private emailPollingBusy = false;
  private emailLastUid = 0;
  private emailConnectedMailbox: string | null = null;
  private emailLastPollAt: string | null = null;
  private emailLastPollError: string | null = null;
  private emailLastEventPreview: string | null = null;

  constructor(
    private readonly store: KinatikStore,
    private readonly executor: WorkflowExecutor
  ) {}

  /**
   * Handle an inbound WhatsApp, Teams, or Slack message:
   * 1. Resolve pending confirmations when user replies YES/NO.
   * 2. Otherwise match enabled triggers, store pending confirmations, and reply back asking for YES.
   */
  public async handleInboundChat(opts: {
    channel: ChatChannel;
    senderKey: string;
    replyTarget: string;
    messageText: string;
    hookSlug?: string;
    rawPayload?: Record<string, unknown>;
    replyMeta?: Record<string, string>;
    dryRun?: boolean;
    sendReply?: (text: string) => Promise<void>;
  }): Promise<ChatDispatchResult> {
    const text = opts.messageText.trim();
    if (!text) return { action: 'ignored', runs: [] };

    const activePending = this.store.listActivePendingConfirmations(opts.channel, opts.senderKey);
    if (activePending.length > 0) {
      const decision = parseConfirmationDecision(text);
      if (decision === 'yes') {
        const startedRuns: ExecutionRun[] = [];
        const names: string[] = [];
        for (const pending of activePending) {
          this.store.deletePendingConfirmation(pending.id);
          const flow = this.store.getFlow(pending.flowId);
          if (!flow) continue;
          names.push(flow.name);
          const run = this.executor.startRun({
            flow,
            mode: 'from_block',
            startNodeId: pending.triggerNodeId,
            triggerSource: channelDisplayName(opts.channel),
            inputPayload: pending.inputPayload,
            replyContext: {
              whatsappJid: opts.channel === 'whatsapp' ? pending.replyTarget : undefined,
              slackChannel: opts.channel === 'slack' ? pending.replyTarget : undefined,
              slackThreadTs: opts.channel === 'slack' ? pending.replyMeta?.threadTs : undefined,
              teamsReplyUrl: opts.channel === 'teams' ? pending.replyTarget : undefined,
            },
            dryRun: opts.dryRun ?? false,
          });
          startedRuns.push(run);
        }

        const replyText =
          startedRuns.length > 0
            ? `Confirmed. Starting workflow${names.length > 1 ? 's' : ''}: ${names.join(', ')}.`
            : 'Confirmed, but the target workflow is no longer available.';
        await opts.sendReply?.(replyText).catch(() => {});
        return { action: 'started', replyText, runs: startedRuns };
      }

      if (decision === 'no') {
        this.store.clearPendingConfirmations(opts.channel, opts.senderKey);
        const replyText = 'Cancelled pending workflow execution.';
        await opts.sendReply?.(replyText).catch(() => {});
        return { action: 'cancelled', replyText, runs: [] };
      }
    }

    const matches = this.findMatchingChatTriggers(opts.channel, opts.senderKey, text, opts.hookSlug);
    if (matches.length === 0) {
      if (activePending.length > 0) {
        const names = activePending.map((p) => p.flowName).join(', ');
        const replyText = `Waiting for confirmation to start "${names}". Reply YES to proceed or NO to cancel.`;
        await opts.sendReply?.(replyText).catch(() => {});
        return { action: 'reminded', replyText, runs: [] };
      }
      return { action: 'ignored', runs: [] };
    }

    const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS).toISOString();
    const prompts: string[] = [];
    const preview = text.length > 90 ? `${text.slice(0, 87)}...` : text;

    for (const { flow, node } of matches) {
      const payload = {
        channel: opts.channel,
        from: opts.senderKey,
        replyTarget: opts.replyTarget,
        message: text,
        ...(opts.rawPayload ?? {}),
      };
      this.store.savePendingConfirmation({
        channel: opts.channel,
        senderKey: opts.senderKey,
        replyTarget: opts.replyTarget,
        flowId: flow.id,
        flowName: flow.name,
        triggerNodeId: node.id,
        originalMessage: text,
        inputPayload: payload,
        replyMeta: opts.replyMeta,
        expiresAt,
      });

      const customPrompt = node.triggerConfig?.confirmationPrompt?.trim();
      prompts.push(
        customPrompt
          ? customPrompt.replace(/\{flow\}/gi, flow.name).replace(/\{message\}/gi, preview)
          : `Confirm running workflow "${flow.name}" for message: "${preview}"?\nReply YES to start or NO to cancel.`
      );
    }

    const replyText = prompts.join('\n\n');
    await opts.sendReply?.(replyText).catch(() => {});
    return {
      action: 'awaiting_confirmation',
      replyText,
      runs: [],
      pendingCount: matches.length,
    };
  }

  /**
   * Match an inbound email against flexible user rules and execute immediately without confirmation.
   */
  public handleInboundEmail(opts: InboundEmailMessage & { hookSlug?: string; dryRun?: boolean }): ExecutionRun[] {
    const flows = this.store.listFlows();
    const started: ExecutionRun[] = [];

    for (const item of flows) {
      const flow = this.store.getFlow(item.id);
      if (!flow) continue;

      for (const node of flow.nodes) {
        if (node.kind !== 'trigger' || node.triggerConfig?.type !== 'email') continue;
        if (node.triggerConfig.enabled === false) continue;
        if (opts.hookSlug && node.triggerConfig.hookSlug !== opts.hookSlug && flow.id !== opts.hookSlug) {
          continue;
        }
        if (!matchesEmailRules(node.triggerConfig, opts)) continue;

        const run = this.executor.startRun({
          flow,
          mode: 'from_block',
          startNodeId: node.id,
          triggerSource: 'Email',
          inputPayload: {
            from: opts.from,
            to: opts.to,
            subject: opts.subject,
            body: opts.body,
            messageId: opts.messageId,
          },
          dryRun: opts.dryRun ?? false,
        });
        started.push(run);
      }
    }

    return started;
  }

  private findMatchingChatTriggers(
    channel: ChatChannel,
    senderKey: string,
    messageText: string,
    hookSlug?: string
  ): Array<{ flow: FlowRecord; node: FlowNode }> {
    const list = this.store.listFlows();
    const out: Array<{ flow: FlowRecord; node: FlowNode }> = [];

    for (const item of list) {
      // Any workflow with an enabled trigger listener can respond immediately during live local testing.
      const flow = this.store.getFlow(item.id);
      if (!flow) continue;

      for (const node of flow.nodes) {
        if (node.kind !== 'trigger' || node.triggerConfig?.type !== channel) continue;
        if (node.triggerConfig.enabled === false) continue;
        if (hookSlug && node.triggerConfig.hookSlug !== hookSlug && flow.id !== hookSlug) continue;
        if (!matchesChatTrigger(node.triggerConfig, senderKey, messageText)) continue;
        out.push({ flow, node });
      }
    }

    return out;
  }

  /** Send an outbound/confirmation reply to Slack via Bot Token or Incoming Webhook URL. */
  public async sendSlackMessage(targetChannel: string | undefined, text: string, threadTs?: string): Promise<void> {
    const slack = this.store.getRawAppIntegration('slack');
    const botToken = slack?.secrets.botToken?.trim();
    const channel = targetChannel?.trim() || slack?.config.defaultChannel?.trim();

    if (botToken && channel) {
      const resp = await fetch('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Authorization: `Bearer ${botToken}`,
        },
        body: JSON.stringify({
          channel,
          text,
          ...(threadTs ? { thread_ts: threadTs } : {}),
        }),
      });
      const json = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || `Slack chat.postMessage failed (${resp.status})`);
      }
      return;
    }

    if (slack?.config.webhookUrl) {
      const resp = await fetch(slack.config.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!resp.ok) throw new Error(`Slack webhook returned HTTP ${resp.status}`);
      return;
    }

    throw new Error('Slack Bot Token + Channel or Webhook URL is required to send messages.');
  }

  /** Send an outbound/confirmation reply to Microsoft Teams via Webhook URL. */
  public async sendTeamsMessage(text: string, replyUrl?: string): Promise<void> {
    const teams = this.store.getRawAppIntegration('teams');
    const targetUrl = replyUrl?.startsWith('http') ? replyUrl : teams?.config.webhookUrl;
    if (!targetUrl) {
      throw new Error('Teams Webhook URL is not configured in Connections -> App Integrations.');
    }
    const resp = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildTeamsWebhookPayload(targetUrl, text)),
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`Teams webhook returned HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 160)}` : ''}`);
    }
  }

  /** Synchronize background Slack Socket Mode & Email IMAP listeners with persisted settings. */
  public async reloadListeners(): Promise<void> {
    await this.syncSlackSocketMode();
    this.syncEmailImapPoller();
  }

  private async syncSlackSocketMode(): Promise<void> {
    this.stopSlackSocketMode();
    const slack = this.store.getRawAppIntegration('slack');
    const appToken = slack?.secrets.appToken?.trim();
    const botToken = slack?.secrets.botToken?.trim();
    if (!slack?.enabled || slack.config.mode === 'webhook_only' || !appToken) {
      return;
    }

    if (botToken) {
      try {
        const authResp = await fetch('https://slack.com/api/auth.test', {
          method: 'POST',
          headers: { Authorization: `Bearer ${botToken}` },
        });
        const authData = (await authResp.json()) as { ok?: boolean; user_id?: string };
        if (authData.ok && authData.user_id) {
          this.slackBotUserId = authData.user_id;
        }
      } catch {
        // Non-fatal; fallback filters ev.bot_id.
      }
    }

    this.slackStatus = 'connecting';
    this.slackError = null;
    try {
      const openResp = await fetch('https://slack.com/api/apps.connections.open', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${appToken}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });
      const data = (await openResp.json()) as { ok?: boolean; url?: string; error?: string };
      if (!data.ok || !data.url) {
        throw new Error(data.error || `Slack apps.connections.open failed (${openResp.status})`);
      }

      const ws = new WebSocket(data.url);
      this.slackWs = ws;

      // Wait briefly for the WebSocket handshake so Connection Test returns 'connected' immediately instead of 'connecting'.
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 3500);

        ws.addEventListener('open', () => {
          if (this.slackWs === ws) {
            this.slackStatus = 'connected';
            this.slackError = null;
          }
          done();
        });

        ws.addEventListener('message', (evt) => {
          void this.handleSlackSocketFrame(ws, String(evt.data));
        });

        ws.addEventListener('close', () => {
          if (this.slackWs !== ws) {
            done();
            return;
          }
          this.slackWs = null;
          this.slackStatus = 'disconnected';
          this.slackReconnectTimer = setTimeout(() => {
            void this.syncSlackSocketMode();
          }, 5000);
          done();
        });

        ws.addEventListener('error', () => {
          if (this.slackWs === ws) {
            this.slackStatus = 'error';
            this.slackError = 'Slack Socket Mode connection error.';
          }
          done();
        });
      });
    } catch (err) {
      this.slackStatus = 'error';
      this.slackError = err instanceof Error ? err.message : String(err);
    }
  }

  private async handleSlackSocketFrame(ws: WebSocket, raw: string): Promise<void> {
    try {
      const frame = JSON.parse(raw) as {
        envelope_id?: string;
        type?: string;
        payload?: {
          event?: {
            type?: string;
            subtype?: string;
            bot_id?: string;
            user?: string;
            text?: string;
            blocks?: unknown;
            channel?: string;
            ts?: string;
            event_ts?: string;
            thread_ts?: string;
          };
        };
      };

      if (frame.envelope_id && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ envelope_id: frame.envelope_id }));
      }

      // Slack instructs Socket Mode clients to reconnect when it sends an explicit disconnect notice.
      if (frame.type === 'disconnect') {
        ws.close();
        return;
      }

      if (frame.type !== 'events_api') return;
      const slackEvent = frame.payload?.event;
      if (!slackEvent || slackEvent.bot_id || slackEvent.subtype === 'bot_message') return;
      if (this.slackBotUserId && slackEvent.user === this.slackBotUserId) return;
      if (slackEvent.type !== 'message' && slackEvent.type !== 'app_mention') return;
      if (!slackEvent.channel) return;

      const cleanText = normalizeSlackInboundText(slackEvent.text, slackEvent.blocks);
      if (!cleanText) return;

      // Slack can emit both `message` and `app_mention` for the same ts when mentioning the bot; deduplicate cleanly.
      const dedupTs = slackEvent.ts || slackEvent.event_ts;
      if (dedupTs) {
        const key = `${slackEvent.channel}:${dedupTs}`;
        if (this.seenSlackEventKeys.has(key)) return;
        this.seenSlackEventKeys.add(key);
        if (this.seenSlackEventKeys.size > 400) {
          const oldest = this.seenSlackEventKeys.values().next().value;
          if (oldest) this.seenSlackEventKeys.delete(oldest);
        }
      }

      this.slackLastEventAt = new Date().toISOString();
      this.slackLastEventPreview = `${slackEvent.channel}: ${cleanText.slice(0, 60)}`;

      const senderKey = `${slackEvent.channel}:${slackEvent.user || 'user'}`;
      const threadTs = slackEvent.thread_ts || slackEvent.ts;
      await this.handleInboundChat({
        channel: 'slack',
        senderKey,
        replyTarget: slackEvent.channel,
        messageText: cleanText,
        replyMeta: threadTs ? { threadTs } : undefined,
        sendReply: async (reply) => {
          try {
            await this.sendSlackMessage(slackEvent.channel, reply, threadTs);
            this.slackError = null;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.slackError = `Slack reply failed (${msg})${
              msg.includes('not_in_channel') ? ' — type /invite @YourBot in that channel.' : ''
            }`;
            throw err;
          }
        },
      });
    } catch {
      // Ignore malformed Slack frames.
    }
  }

  private stopSlackSocketMode(): void {
    if (this.slackReconnectTimer) {
      clearTimeout(this.slackReconnectTimer);
      this.slackReconnectTimer = null;
    }
    if (this.slackWs) {
      const ws = this.slackWs;
      this.slackWs = null;
      ws.close();
    }
    this.slackStatus = 'disconnected';
  }

  private syncEmailImapPoller(): void {
    if (this.emailPollTimer) {
      clearInterval(this.emailPollTimer);
      this.emailPollTimer = null;
    }
    const email = this.store.getRawAppIntegration('email');
    const imapHost = email?.config.imapHost?.trim();
    const imapUser = (email?.config.imapUser || email?.config.user || '').trim();
    const hasBasicPass = Boolean((email?.secrets.imapPassword || email?.secrets.password || '').trim());
    const hasOAuthCreds =
      email?.config.authType === 'oauth2' &&
      Boolean((email.secrets.refreshToken || email.secrets.accessToken || '').trim());

    if (!email?.enabled || !imapHost || !imapUser || (!hasBasicPass && !hasOAuthCreds)) {
      this.emailConnectedMailbox = null;
      return;
    }

    // Reset baseline UID if the monitored mailbox address changed so new inbox polling baselines cleanly.
    if (this.emailConnectedMailbox && this.emailConnectedMailbox !== imapUser) {
      this.emailLastUid = 0;
    }
    this.emailConnectedMailbox = imapUser;
    this.emailLastPollError = null;

    const sec = Math.max(10, Number(email.config.pollIntervalSec || 30) || 30);
    this.emailPollTimer = setInterval(() => {
      void this.pollImapOnce();
    }, sec * 1000);
    void this.pollImapOnce();
  }

  private async pollImapOnce(): Promise<void> {
    if (this.emailPollingBusy) return;
    const email = this.store.getRawAppIntegration('email');
    const imapHost = email?.config.imapHost?.trim();
    if (!email?.enabled || !imapHost) return;

    this.emailPollingBusy = true;
    let client: ImapFlow | null = null;
    try {
      const auth = await resolveImapAuthConfig(this.store, email);
      if (!auth) return;
      client = new ImapFlow({
        host: imapHost,
        port: Number(email.config.imapPort || 993),
        secure: email.config.imapSecure !== 'false',
        auth,
        logger: false,
      });
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try {
        // On initial poll, bookmark current INBOX uidNext so old unread mail does not fire unexpectedly.
        const currentHighWatermark = Math.max(0, (client.mailbox ? client.mailbox.uidNext : 1) - 1);
        if (this.emailLastUid === 0) {
          this.emailLastUid = currentHighWatermark;
        } else if (currentHighWatermark > this.emailLastUid) {
          const range = `${this.emailLastUid + 1}:*`;
          const uids = (await client.search({ uid: range }, { uid: true })) || [];
          const newUids = uids.filter((u) => u > this.emailLastUid).slice(-10);
          for (const uid of newUids) {
            const msg = await client.fetchOne(String(uid), { envelope: true, source: true, uid: true }, { uid: true });
            if (!msg || !msg.source) continue;
            const parsed = parseSimpleRawEmail(msg.source, msg.envelope);
            this.emailLastUid = Math.max(this.emailLastUid, uid);
            this.emailLastEventPreview = `${parsed.from || 'unknown'}: ${parsed.subject || '(no subject)'}`.slice(0, 70);
            const runs = this.handleInboundEmail(parsed);
            if (runs.length > 0) {
              await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }).catch(() => {});
            }
          }
          if (currentHighWatermark > this.emailLastUid) {
            this.emailLastUid = currentHighWatermark;
          }
        }
        this.emailLastPollAt = new Date().toISOString();
        this.emailLastPollError = null;
      } finally {
        lock.release();
      }
      await client.logout().catch(() => {});
    } catch (err) {
      this.emailLastPollError = err instanceof Error ? err.message : String(err);
    } finally {
      this.emailPollingBusy = false;
    }
  }

  public getListenerStatuses(): {
    slackSocket: string;
    slackError: string | null;
    slackLastEventAt: string | null;
    slackLastEventPreview: string | null;
    emailImapActive: boolean;
    emailConnectedMailbox: string | null;
    emailLastPollAt: string | null;
    emailLastPollError: string | null;
    emailLastEventPreview: string | null;
  } {
    return {
      slackSocket: this.slackStatus,
      slackError: this.slackError,
      slackLastEventAt: this.slackLastEventAt,
      slackLastEventPreview: this.slackLastEventPreview,
      emailImapActive: this.emailPollTimer !== null,
      emailConnectedMailbox: this.emailConnectedMailbox,
      emailLastPollAt: this.emailLastPollAt,
      emailLastPollError: this.emailLastPollError,
      emailLastEventPreview: this.emailLastEventPreview,
    };
  }

  public async stopAll(): Promise<void> {
    this.stopSlackSocketMode();
    if (this.emailPollTimer) {
      clearInterval(this.emailPollTimer);
      this.emailPollTimer = null;
    }
  }
}
