import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { FlowAsset, LocalAgentToolName, ProviderConfig } from '../shared/types.js';
import { saveAssetFromBase64 } from './assets.js';
import { AgentToolDef } from './mcpClient.js';
import { generateImageWithProvider, ImageGenerationUnsupportedError } from './providers.js';

const DEFAULT_CMD_TIMEOUT_MS = 30_000;
const MAX_CMD_OUTPUT_CHARS = 12_000;

/**
 * Resolve leading `~` or relative paths cleanly against Home or current workspace.
 */
function resolveLocalPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  const home = os.homedir();
  if (trimmed === '~') return home;
  if (trimmed.startsWith('~/')) return path.join(home, trimmed.slice(2));
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(process.cwd(), trimmed);
}

const TERMINAL_EXEC_DEF: AgentToolDef = {
  name: 'terminal_exec',
  description:
    'Run a shell command locally on the user PC (create/read/rename files, scripts, git, CLI) and return exit code, stdout, and stderr.',
  inputSchema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Shell command to execute.' },
      cwd: { type: 'string', description: 'Optional working directory (~ supported).' },
    },
    required: ['command'],
  },
};

const GENERATE_IMAGE_DEF: AgentToolDef = {
  name: 'generate_image',
  description:
    'Generate a real AI image via the connected AI provider (returns the saved PNG path, or reports IMAGE_GENERATION_NOT_SUPPORTED if unsupported).',
  inputSchema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'Detailed visual prompt for the image to generate.' },
      filename: { type: 'string', description: 'Optional output filename, e.g. bird.png.' },
    },
    required: ['prompt'],
  },
};

function runShellCommand(command: string, rawCwd?: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    const cwd = rawCwd?.trim() ? resolveLocalPath(rawCwd) : process.cwd();
    const child = spawn(command, {
      shell: process.env.SHELL || true,
      cwd,
      env: process.env,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (note?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const outCombined = [
        note ? `[${note}]` : '',
        stdout ? `stdout:\n${stdout.slice(0, MAX_CMD_OUTPUT_CHARS)}` : '',
        stderr ? `stderr:\n${stderr.slice(0, MAX_CMD_OUTPUT_CHARS)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      resolve(outCombined || 'Command finished with empty output.');
    };

    const onAbort = () => {
      child.kill('SIGTERM');
      finish('aborted by user');
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      finish(`timed out after ${DEFAULT_CMD_TIMEOUT_MS / 1000}s`);
    }, DEFAULT_CMD_TIMEOUT_MS);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_CMD_OUTPUT_CHARS) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_CMD_OUTPUT_CHARS) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => finish(`spawn error: ${err.message}`));
    child.on('close', (code) => finish(`exit=${code ?? 0}`));
  });
}

export interface LocalToolbox {
  tools: AgentToolDef[];
  hasTool: (name: string) => boolean;
  callTool: (name: string, args: Record<string, unknown>) => Promise<string>;
}

export interface LocalToolboxImageContext {
  provider: ProviderConfig;
  apiKeyOverride?: string;
  modelOverride?: string;
  assetsDir?: string;
  dryRun?: boolean;
  onAssetSaved?: (asset: FlowAsset) => void;
}

/**
 * Create a lightweight built-in tool pool for a local Kinatik Agent run.
 * Exposes `terminal_exec` and `generate_image` (real AI image generation without Python/PIL).
 *
 * @param params Optional allowlist (`undefined` enables all; `[]` disables), image provider context, and abort signal.
 */
export function createLocalToolbox(params: {
  enabledList?: string[];
  existingMcpToolNames?: Set<string>;
  imageContext?: LocalToolboxImageContext;
  signal?: AbortSignal;
}): LocalToolbox {
  const defaultOrder: LocalAgentToolName[] = ['terminal_exec', 'generate_image'];
  const allowSet =
    params.enabledList !== undefined ? new Set(params.enabledList) : new Set<string>(defaultOrder);
  const existing = params.existingMcpToolNames ?? new Set<string>();

  const tools: AgentToolDef[] = [];
  if (allowSet.has('terminal_exec') && !existing.has('terminal_exec')) {
    tools.push(TERMINAL_EXEC_DEF);
  }
  if (allowSet.has('generate_image') && !existing.has('generate_image') && params.imageContext) {
    tools.push(GENERATE_IMAGE_DEF);
  }

  const toolSet = new Set(tools.map((t) => t.name));

  return {
    tools,
    hasTool: (name) => toolSet.has(name),
    callTool: async (name, args) => {
      if (!toolSet.has(name)) {
        return `Built-in local tool '${name}' is disabled.`;
      }
      if (name === 'generate_image') {
        if (!params.imageContext) {
          return 'IMAGE_GENERATION_NOT_SUPPORTED: No AI provider context is attached to generate images.';
        }
        const imgPrompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
        if (!imgPrompt) return 'Error: prompt string is required for generate_image.';
        const rawName = typeof args.filename === 'string' && args.filename.trim() ? args.filename.trim() : '';
        try {
          const generated = await generateImageWithProvider({
            provider: params.imageContext.provider,
            apiKeyOverride: params.imageContext.apiKeyOverride,
            modelOverride: params.imageContext.modelOverride,
            prompt: imgPrompt,
            signal: params.signal,
            dryRun: params.imageContext.dryRun,
          });
          const ext = generated.mimeType.includes('jpeg')
            ? '.jpg'
            : generated.mimeType.includes('webp')
              ? '.webp'
              : '.png';
          const baseName = path.basename(rawName || `image-${Date.now().toString(36)}${ext}`);
          const fileName = /\.(png|jpe?g|webp)$/i.test(baseName) ? baseName : `${baseName}${ext}`;
          const asset = saveAssetFromBase64({
            name: fileName,
            mimeType: generated.mimeType,
            dataBase64: generated.buffer.toString('base64'),
            assetsDir: params.imageContext.assetsDir,
          });
          params.imageContext.onAssetSaved?.(asset);
          return `Generated AI image '${asset.name}' (${asset.mimeType}, ${asset.sizeBytes} bytes, model=${generated.model}) saved at ${asset.localPath}. [OUTPUT_FILE: ${asset.localPath}]`;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (err instanceof ImageGenerationUnsupportedError) {
            return `IMAGE_GENERATION_NOT_SUPPORTED: ${msg} Do NOT use python3, PIL, SVG, ASCII, or fallback scripts; tell the user directly that AI image generation is not supported by this provider/model.`;
          }
          return `IMAGE_GENERATION_NOT_SUPPORTED: AI image generation failed (${msg}). Do NOT write fallback Python/drawing scripts; report this error to the user.`;
        }
      }
      if (name === 'terminal_exec') {
        const command = typeof args.command === 'string' ? args.command.trim() : '';
        if (!command) return 'Error: command string is required.';
        const cwd = typeof args.cwd === 'string' ? args.cwd : undefined;
        return runShellCommand(command, cwd, params.signal);
      }
      return `Built-in local tool '${name}' is unknown.`;
    },
  };
}

export interface WhatsAppRecipientSpec {
  name?: string;
  phone: string;
  variables?: Record<string, string>;
}

/**
 * Render `{{placeholder}}` variables cleanly against a template string (case-insensitive keys).
 */
export function renderWhatsAppTemplate(template: string, vars: Record<string, string>): string {
  const lowerMap = new Map<string, string>();
  for (const [k, v] of Object.entries(vars)) {
    lowerMap.set(k.trim().toLowerCase(), String(v ?? ''));
  }
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, key: string) => {
    const found = lowerMap.get(key.trim().toLowerCase());
    return found !== undefined ? found : match;
  });
}

const WHATSAPP_LIST_RECIPIENTS_DEF: AgentToolDef = {
  name: 'whatsapp_list_recipients',
  description:
    'Return the configured recipient list (names & phone numbers) and template hint attached to the WhatsApp Connector.',
  inputSchema: { type: 'object', properties: {} },
};

const WHATSAPP_SEND_MESSAGE_DEF: AgentToolDef = {
  name: 'whatsapp_send_message',
  description: 'Send a WhatsApp message to one phone number via the connected WhatsApp session.',
  inputSchema: {
    type: 'object',
    properties: {
      to: { type: 'string', description: 'Recipient phone number with country code (e.g. +919876543210).' },
      message: { type: 'string', description: 'Message text to send.' },
    },
    required: ['to', 'message'],
  },
};

const WHATSAPP_SEND_BULK_DEF: AgentToolDef = {
  name: 'whatsapp_send_template_bulk',
  description:
    'Send an AI-generated template message (supporting {{name}} and custom {{variable}} placeholders) to multiple WhatsApp recipients.',
  inputSchema: {
    type: 'object',
    properties: {
      template: {
        type: 'string',
        description: 'Message template text; supports placeholders like {{name}}.',
      },
      recipients: {
        type: 'array',
        description:
          'Optional list of recipients (objects with phone/name/variables or phone strings). Omit to use all recipients configured on the WhatsApp Connector block.',
        items: { type: 'object' },
      },
      default_variables: {
        type: 'object',
        description: 'Optional fallback placeholder key-value pairs applied to all recipients.',
      },
    },
    required: ['template'],
  },
};

export const WHATSAPP_CONNECTOR_TOOLS = [
  'whatsapp_send_template_bulk',
  'whatsapp_send_message',
  'whatsapp_list_recipients',
] as const;

/**
 * Build callable AI tools for connected native WhatsApp Connector blocks, supporting single sends,
 * multi-recipient broadcasts, and personalized `{{name}}` template rendering.
 */
export function createWhatsAppConnectorToolbox(params: {
  recipients: WhatsAppRecipientSpec[];
  templateHint?: string;
  enabledTools?: string[];
  sendMessage: (to: string, text: string) => Promise<void>;
  signal?: AbortSignal;
}): LocalToolbox {
  const allowSet =
    params.enabledTools !== undefined
      ? new Set(params.enabledTools)
      : new Set<string>(WHATSAPP_CONNECTOR_TOOLS);

  const tools: AgentToolDef[] = [];
  if (allowSet.has('whatsapp_send_template_bulk')) tools.push(WHATSAPP_SEND_BULK_DEF);
  if (allowSet.has('whatsapp_send_message')) tools.push(WHATSAPP_SEND_MESSAGE_DEF);
  if (allowSet.has('whatsapp_list_recipients')) tools.push(WHATSAPP_LIST_RECIPIENTS_DEF);

  const toolSet = new Set(tools.map((t) => t.name));

  return {
    tools,
    hasTool: (name) => toolSet.has(name),
    callTool: async (name, args) => {
      if (!toolSet.has(name)) {
        return `WhatsApp connector tool '${name}' is disabled on this block.`;
      }

      if (name === 'whatsapp_list_recipients') {
        return JSON.stringify({
          count: params.recipients.length,
          recipients: params.recipients,
          templateHint: params.templateHint || null,
        });
      }

      if (name === 'whatsapp_send_message') {
        const to = typeof args.to === 'string' ? args.to.trim() : '';
        const message = typeof args.message === 'string' ? args.message.trim() : '';
        if (!to || !message) {
          return 'Error: both "to" (phone) and "message" are required.';
        }
        await params.sendMessage(to, message);
        return `Sent WhatsApp message to ${to}.`;
      }

      if (name === 'whatsapp_send_template_bulk') {
        const template = typeof args.template === 'string' ? args.template.trim() : '';
        if (!template) return 'Error: "template" string is required.';

        const defaultVars: Record<string, string> = {};
        if (args.default_variables && typeof args.default_variables === 'object') {
          for (const [k, v] of Object.entries(args.default_variables as Record<string, unknown>)) {
            defaultVars[k] = String(v ?? '');
          }
        }

        const rawRecipients = Array.isArray(args.recipients) && args.recipients.length > 0
          ? args.recipients
          : params.recipients;

        const normalized: WhatsAppRecipientSpec[] = [];
        for (const item of rawRecipients) {
          if (typeof item === 'string' && item.trim()) {
            normalized.push({ phone: item.trim() });
          } else if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            const phone = String(obj.phone ?? obj.number ?? obj.to ?? '').trim();
            if (!phone) continue;
            const nameVal = obj.name ? String(obj.name).trim() : undefined;
            const vars: Record<string, string> = {};
            if (obj.variables && typeof obj.variables === 'object') {
              for (const [k, v] of Object.entries(obj.variables as Record<string, unknown>)) {
                vars[k] = String(v ?? '');
              }
            }
            normalized.push({ phone, name: nameVal, variables: vars });
          }
        }

        if (normalized.length === 0) {
          return 'Error: No recipients provided and none are configured on the WhatsApp Connector block.';
        }

        const results: Array<{ phone: string; name?: string; status: 'sent' | 'failed'; preview?: string; error?: string }> = [];
        for (let i = 0; i < normalized.length; i += 1) {
          if (params.signal?.aborted) {
            throw new Error('Aborted by user');
          }
          const rec = normalized[i]!;
          const vars: Record<string, string> = {
            ...defaultVars,
            phone: rec.phone,
            name: rec.name || 'there',
            ...(rec.variables ?? {}),
          };
          const rendered = renderWhatsAppTemplate(template, vars);
          try {
            await params.sendMessage(rec.phone, rendered);
            results.push({ phone: rec.phone, name: rec.name, status: 'sent', preview: rendered.slice(0, 140) });
          } catch (err) {
            results.push({
              phone: rec.phone,
              name: rec.name,
              status: 'failed',
              error: err instanceof Error ? err.message : String(err),
            });
          }
          if (i < normalized.length - 1) {
            await new Promise((r) => setTimeout(r, 250));
          }
        }

        const sentCount = results.filter((r) => r.status === 'sent').length;
        const failedCount = results.length - sentCount;
        return JSON.stringify({ sentCount, failedCount, results });
      }

      return `Unknown WhatsApp tool '${name}'.`;
    },
  };
}
