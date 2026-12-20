import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  WASocket,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { FlowAsset } from '../shared/types.js';
import { getKinatikHome, KinatikStore } from './db.js';
import { WorkflowExecutor } from './executor.js';

export type WhatsAppInboundHandler = (msg: {
  senderPhone: string;
  remoteJid: string;
  text: string;
  sendReply: (replyText: string) => Promise<void>;
}) => Promise<void>;

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'connected'
  | 'error';

export interface WhatsAppStatusSnapshot {
  status: WhatsAppConnectionStatus;
  phoneNumber: string | null;
  qrDataUrl: string | null;
  lastError: string | null;
}

/**
 * Normalize a phone number or JID into a WhatsApp JID (`<digits>@s.whatsapp.net`).
 *
 * @param target Phone number (with or without `+`) or an existing `@s.whatsapp.net` / `@g.us` JID.
 * @returns Normalized WhatsApp JID string.
 */
export function normalizeWhatsAppJid(target: string): string {
  const trimmed = target.trim();
  if (trimmed.includes('@')) return trimmed;
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) {
    throw new Error('Invalid WhatsApp phone number or JID.');
  }
  return `${digits}@s.whatsapp.net`;
}

/**
 * Manages a real WhatsApp Web linked-device session via Baileys, routing incoming
 * messages to published WhatsApp-triggered flows and sending outbound replies.
 */
export class WhatsAppManager {
  private sock: WASocket | null = null;
  private status: WhatsAppConnectionStatus = 'disconnected';
  private phoneNumber: string | null = null;
  private lidUser: string | null = null;
  private qrDataUrl: string | null = null;
  private lastError: string | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private inboundHandler: WhatsAppInboundHandler | null = null;
  private readonly sentMessageIds = new Set<string>();
  private readonly authDir: string;

  constructor(
    private readonly store: KinatikStore,
    private readonly executor: WorkflowExecutor,
    authDir?: string
  ) {
    this.authDir = authDir || path.join(getKinatikHome(), 'whatsapp-auth');
  }

  /** Register confirmation-aware inbound router from MessagingCoordinator. */
  public setInboundHandler(handler: WhatsAppInboundHandler): void {
    this.inboundHandler = handler;
  }

  public getSnapshot(): WhatsAppStatusSnapshot {
    return {
      status: this.status,
      phoneNumber: this.phoneNumber,
      qrDataUrl: this.qrDataUrl,
      lastError: this.lastError,
    };
  }

  /** Automatically resume an existing paired WhatsApp session on daemon startup. */
  public async resumeIfPaired(): Promise<void> {
    if (fs.existsSync(path.join(this.authDir, 'creds.json'))) {
      await this.connect();
    }
  }

  public async connect(): Promise<WhatsAppStatusSnapshot> {
    if (this.status === 'connecting' || this.status === 'connected' || this.status === 'qr_ready') {
      return this.getSnapshot();
    }

    fs.mkdirSync(this.authDir, { recursive: true });
    this.status = 'connecting';
    this.lastError = null;
    this.qrDataUrl = null;

    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      // Fallback to Baileys bundled WA Web version if offline check fails.
    }

    const sock = makeWASocket({
      auth: state,
      version,
      browser: Browsers.macOS('Kinatik'),
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
    });

    this.sock = sock;
    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      if (this.sock !== sock) return;

      if (update.qr) {
        this.qrDataUrl = await QRCode.toDataURL(update.qr, { margin: 1, width: 240 });
        this.status = 'qr_ready';
      }

      if (update.connection === 'open') {
        this.status = 'connected';
        this.qrDataUrl = null;
        this.lastError = null;
        const rawId = sock.user?.id || '';
        const rawLid = (sock.user as { lid?: string } | undefined)?.lid || '';
        this.phoneNumber = rawId.split(':')[0]?.split('@')[0] || null;
        this.lidUser = rawLid.split(':')[0]?.split('@')[0] || null;
        this.store.upsertAppIntegration({
          kind: 'whatsapp',
          name: 'WhatsApp',
          enabled: true,
          config: {
            ...(this.store.getRawAppIntegration('whatsapp')?.config ?? { mode: 'linked_device' }),
            mode: 'linked_device',
            connectedPhone: this.phoneNumber ?? '',
          },
          status: 'connected',
          lastTestedAt: new Date().toISOString(),
          lastError: '',
        });
      }

      if (update.connection === 'close') {
        const statusCode = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output
          ?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        this.sock = null;
        this.qrDataUrl = null;

        if (isLoggedOut) {
          this.status = 'disconnected';
          this.phoneNumber = null;
          this.lastError = 'WhatsApp device was logged out. Scan QR again to reconnect.';
          fs.rmSync(this.authDir, { recursive: true, force: true });
        } else {
          this.status = 'connecting';
          this.lastError = update.lastDisconnect?.error?.message ?? 'Connection closed; reconnecting...';
          this.reconnectTimer = setTimeout(() => {
            this.status = 'disconnected';
            void this.connect();
          }, 3000);
        }
      }
    });

    sock.ev.on('messages.upsert', async (evt) => {
      if (evt.type !== 'notify') return;
      for (const msg of evt.messages) {
        if (msg.key.id && this.sentMessageIds.has(msg.key.id)) continue;

        const remoteJid = msg.key.remoteJid;
        if (!remoteJid || remoteJid === 'status@broadcast') continue;

        const remoteUser = remoteJid.split(':')[0]?.split('@')[0] ?? '';
        const isSelfChat =
          (this.phoneNumber !== null && remoteUser === this.phoneNumber) ||
          (this.lidUser !== null && remoteUser === this.lidUser);

        // Allow self-chat ("Message Yourself") messages so solo users can trigger flows from their own chat;
        // ignore messages the user sent out to other contacts.
        if (msg.key.fromMe && !isSelfChat) continue;

        const text =
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          msg.message?.imageMessage?.caption ||
          msg.message?.videoMessage?.caption ||
          '';
        if (!text.trim()) continue;

        const senderKey = isSelfChat && this.phoneNumber ? this.phoneNumber : remoteUser;
        await this.dispatchInboundMessage(remoteJid, senderKey, text.trim());
      }
    });

    return this.getSnapshot();
  }

  private async dispatchInboundMessage(remoteJid: string, senderPhone: string, text: string): Promise<void> {
    if (this.inboundHandler) {
      await this.inboundHandler({
        senderPhone,
        remoteJid,
        text,
        sendReply: (reply) => this.sendMessage(remoteJid, reply),
      });
      return;
    }

    const flows = this.store.listFlows();
    for (const item of flows) {
      const flow = this.store.getFlow(item.id);
      if (!flow) continue;

      for (const node of flow.nodes) {
        if (node.kind !== 'trigger' || node.triggerConfig?.type !== 'whatsapp') continue;
        if (node.triggerConfig.enabled === false) continue;

        const filterPhone = node.triggerConfig.whatsappPhone?.replace(/[^\d]/g, '');
        if (filterPhone && !senderPhone.includes(filterPhone)) continue;

        this.executor.startRun({
          flow,
          mode: 'from_block',
          startNodeId: node.id,
          triggerSource: 'WhatsApp',
          inputPayload: {
            from: senderPhone,
            jid: remoteJid,
            message: text,
          },
          replyContext: { whatsappJid: remoteJid },
          dryRun: false,
        });
      }
    }
  }

  public async sendMessage(target: string, text: string): Promise<void> {
    if (!this.sock || this.status !== 'connected') {
      throw new Error('WhatsApp linked device is not connected. Pair via Connections -> WhatsApp first.');
    }
    const jid = normalizeWhatsAppJid(target);
    const sent = await this.sock.sendMessage(jid, { text });
    const sentId = sent?.key?.id;
    if (sentId) {
      this.sentMessageIds.add(sentId);
      if (this.sentMessageIds.size > 500) {
        const oldest = this.sentMessageIds.values().next().value;
        if (oldest) this.sentMessageIds.delete(oldest);
      }
    }
  }

  /**
   * Deliver a local FlowAsset (image, video, audio, or generic file) to a WhatsApp recipient
   * via the active Baileys session, tracking the sent message ID so echo handlers ignore it.
   */
  public async sendAsset(target: string, asset: FlowAsset, caption?: string): Promise<void> {
    if (!this.sock || this.status !== 'connected') {
      throw new Error('WhatsApp linked device is not connected. Pair via Connections -> WhatsApp first.');
    }
    if (!fs.existsSync(asset.localPath)) {
      throw new Error(`Output asset file not found on disk: ${asset.localPath}`);
    }
    const jid = normalizeWhatsAppJid(target);
    const buffer = fs.readFileSync(asset.localPath);

    let sent: Awaited<ReturnType<WASocket['sendMessage']>> | undefined;
    if (asset.kind === 'image') {
      sent = await this.sock.sendMessage(jid, {
        image: buffer,
        mimetype: asset.mimeType,
        caption: caption || asset.name,
      });
    } else if (asset.kind === 'video') {
      sent = await this.sock.sendMessage(jid, {
        video: buffer,
        mimetype: asset.mimeType,
        caption: caption || asset.name,
      });
    } else if (asset.kind === 'audio') {
      sent = await this.sock.sendMessage(jid, {
        audio: buffer,
        mimetype: asset.mimeType,
      });
    } else {
      sent = await this.sock.sendMessage(jid, {
        document: buffer,
        fileName: asset.name,
        mimetype: asset.mimeType,
        caption: caption || asset.name,
      });
    }

    const sentId = sent?.key?.id;
    if (sentId) {
      this.sentMessageIds.add(sentId);
      if (this.sentMessageIds.size > 500) {
        const oldest = this.sentMessageIds.values().next().value;
        if (oldest) this.sentMessageIds.delete(oldest);
      }
    }
  }

  public async disconnect(logout = false): Promise<WhatsAppStatusSnapshot> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sock) {
      if (logout) {
        await this.sock.logout().catch(() => {});
      } else {
        this.sock.end(undefined);
      }
      this.sock = null;
    }
    if (logout) {
      fs.rmSync(this.authDir, { recursive: true, force: true });
    }
    this.status = 'disconnected';
    this.phoneNumber = null;
    this.qrDataUrl = null;
    this.lastError = null;
    return this.getSnapshot();
  }
}
