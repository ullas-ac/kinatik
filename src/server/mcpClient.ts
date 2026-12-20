import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpBlockConfig } from '../shared/types.js';

export interface McpExecutionResult {
  output: string;
  toolsDiscovered: string[];
}

export interface AgentToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/**
 * Trim verbose multi-paragraph MCP tool descriptions down to a concise single sentence/summary
 * so unnecessary schema prose does not inflate per-turn input token counts.
 */
export function compactToolDescription(raw: string | undefined, fallback: string, maxChars = 140): string {
  const cleaned = (raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= maxChars) return cleaned;
  const firstPeriod = cleaned.indexOf('. ');
  if (firstPeriod > 24 && firstPeriod + 1 <= maxChars) {
    return cleaned.slice(0, firstPeriod + 1);
  }
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Strip non-essential JSON Schema metadata (`$schema`, `$id`, `title`, `$comment`, `examples`, `default`,
 * `additionalProperties`) and shorten long nested descriptions across all LLM providers to minimize token overhead.
 */
export function compactJsonSchema(node: unknown): Record<string, unknown> {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    return { type: 'object', properties: {} };
  }
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const dropped = new Set(['$schema', '$id', 'title', '$comment', 'examples', 'default', 'additionalProperties']);

  for (const [k, v] of Object.entries(src)) {
    if (dropped.has(k)) continue;
    if (k === 'description' && typeof v === 'string') {
      out.description = compactToolDescription(v, '', 100);
    } else if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const nextProps: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        nextProps[pk] = compactJsonSchema(pv);
      }
      out.properties = nextProps;
    } else if (k === 'items' && v && typeof v === 'object') {
      out.items = Array.isArray(v) ? v.map((item) => compactJsonSchema(item)) : compactJsonSchema(v);
    } else if ((k === 'anyOf' || k === 'oneOf' || k === 'allOf') && Array.isArray(v)) {
      out[k] = v.map((branch) => compactJsonSchema(branch));
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Expand `~` and `.` paths cleanly for stdio MCP args so filesystem MCP servers
 * started from the app directory also grant access to the user's home/Desktop folders.
 */
function resolveStdioArgs(command: string, rawArgs: string[]): string[] {
  const home = os.homedir();
  const isFilesystemServer = rawArgs.some((a) => a.includes('server-filesystem')) || command.includes('filesystem');
  const out: string[] = [];

  for (const arg of rawArgs) {
    if (arg === '~' || arg.startsWith('~/')) {
      out.push(arg === '~' ? home : path.join(home, arg.slice(2)));
    } else if (isFilesystemServer && arg === '.') {
      // Allow both current workspace and home directory (including ~/Desktop) out of the box.
      out.push(process.cwd());
      if (home !== process.cwd()) out.push(home);
    } else {
      out.push(arg);
    }
  }
  return Array.from(new Set(out));
}

async function openMcpClient(config: McpBlockConfig): Promise<Client> {
  const client = new Client({ name: 'kinatik-studio', version: '0.1.0' }, { capabilities: {} });

  let transport: StdioClientTransport | StreamableHTTPClientTransport;
  if (config.transport === 'http') {
    if (!config.url) {
      throw new Error('HTTP MCP block requires a server URL.');
    }
    transport = new StreamableHTTPClientTransport(new URL(config.url), {
      requestInit: config.headers ? { headers: config.headers } : undefined,
    });
  } else {
    if (!config.command) {
      throw new Error('Stdio MCP block requires a command.');
    }
    const mergedEnv = config.env
      ? (Object.fromEntries(
          Object.entries({ ...process.env, ...config.env }).filter(([, v]) => typeof v === 'string')
        ) as Record<string, string>)
      : undefined;
    transport = new StdioClientTransport({
      command: config.command,
      args: resolveStdioArgs(config.command, config.args ?? []),
      env: mergedEnv,
    });
  }

  await client.connect(transport);
  return client;
}

function formatToolCallOutput(callResult: Awaited<ReturnType<Client['callTool']>>): string {
  const contentArr = Array.isArray(callResult.content) ? callResult.content : [];
  const textParts = contentArr
    .map((item) => {
      if (typeof item === 'object' && item && 'text' in item && typeof item.text === 'string') {
        return item.text;
      }
      return JSON.stringify(item);
    })
    .join('\n');
  const raw = textParts || JSON.stringify(callResult);
  return callResult.isError ? `Tool error: ${raw}` : raw;
}

/**
 * Live session pool exposing tools from one or more attached MCP servers to an autonomous Agent run.
 */
export interface McpToolbox {
  tools: AgentToolDef[];
  callTool: (name: string, args: Record<string, unknown>) => Promise<string>;
  close: () => Promise<void>;
}

/**
 * Connect to all MCP server configs attached to an Agent block and expose their JSON-schema tools
 * so the LLM can execute real filesystem/API/external actions across multiple tool turns.
 */
export async function openMcpToolbox(configs: McpBlockConfig[], signal?: AbortSignal): Promise<McpToolbox> {
  const clients: Client[] = [];
  const toolToClient = new Map<string, { client: Client; originalName: string }>();
  const tools: AgentToolDef[] = [];

  const closeAllClients = () => {
    for (const c of clients) {
      void c.close().catch(() => {});
    }
  };
  signal?.addEventListener('abort', closeAllClients, { once: true });

  for (const cfg of configs) {
    if (signal?.aborted) break;
    try {
      const connectPromise = openMcpClient(cfg);
      const client = signal
        ? await Promise.race([
            connectPromise,
            new Promise<never>((_, reject) => {
              if (signal.aborted) reject(new Error('Aborted by user'));
              signal.addEventListener('abort', () => reject(new Error('Aborted by user')), { once: true });
            }),
          ])
        : await connectPromise;
      if (signal?.aborted) {
        void client.close().catch(() => {});
        break;
      }
      clients.push(client);
      const listed = await client.listTools();
      if (signal?.aborted) break;
      const allowedSet = cfg.enabledTools !== undefined ? new Set(cfg.enabledTools) : null;
      for (const t of listed.tools) {
        if (allowedSet && !allowedSet.has(t.name)) continue;
        // Keep exact tool name when unique; suffix only on cross-server collision.
        let exposedName = t.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
        if (toolToClient.has(exposedName)) {
          exposedName = `${exposedName.slice(0, 56)}_${clients.length}`;
        }
        toolToClient.set(exposedName, { client, originalName: t.name });
        tools.push({
          name: exposedName,
          description: compactToolDescription(t.description, t.name),
          inputSchema: compactJsonSchema(t.inputSchema),
        });
      }
    } catch {
      // Skip failing or aborted server while keeping healthy attached servers available.
    }
  }

  return {
    tools,
    callTool: async (name: string, args: Record<string, unknown>) => {
      if (signal?.aborted) {
        throw new Error('Aborted by user');
      }
      const entry = toolToClient.get(name);
      if (!entry) {
        return `Unknown tool '${name}'. Available tools: ${tools.map((t) => t.name).join(', ')}`;
      }
      try {
        const res = await entry.client.callTool({ name: entry.originalName, arguments: args });
        return formatToolCallOutput(res);
      } catch (err) {
        return `Tool execution error (${name}): ${err instanceof Error ? err.message : String(err)}`;
      }
    },
    close: async () => {
      signal?.removeEventListener('abort', closeAllClients);
      await Promise.all(clients.map((c) => c.close().catch(() => {})));
    },
  };
}

/**
 * Connect to a configured MCP block (stdio or Streamable HTTP), discover tools, and optionally call a tool.
 *
 * @param config MCP block transport and optional tool invocation settings.
 * @param upstreamInput Text payload from the upstream workflow block.
 * @param dryRun When true, skips spawning external processes/HTTP calls and returns a safe summary.
 * @returns Textual output from the tool call or discovered tool list.
 */
export async function executeMcpBlock(
  config: McpBlockConfig | undefined,
  upstreamInput: string,
  dryRun = false
): Promise<McpExecutionResult> {
  if (!config) {
    return {
      output: upstreamInput || 'MCP block executed (no transport configured).',
      toolsDiscovered: [],
    };
  }

  if (dryRun) {
    const target = config.transport === 'http' ? config.url : `${config.command ?? 'npx'} ${(config.args ?? []).join(' ')}`;
    return {
      output: `[Dry-Run · MCP ${config.transport}] ${target}${config.toolName ? ` -> ${config.toolName}` : ''}`,
      toolsDiscovered: config.toolName ? [config.toolName] : [],
    };
  }

  const client = await openMcpClient(config);

  try {
    const listed = await client.listTools();
    const toolsDiscovered = listed.tools.map((t) => t.name);

    if (config.toolName) {
      let parsedArgs: Record<string, unknown> = {};
      if (config.toolArgsJson?.trim()) {
        try {
          parsedArgs = JSON.parse(config.toolArgsJson) as Record<string, unknown>;
        } catch {
          parsedArgs = { input: upstreamInput };
        }
      } else if (upstreamInput) {
        parsedArgs = { input: upstreamInput };
      }

      const callResult = await client.callTool({
        name: config.toolName,
        arguments: parsedArgs,
      });

      return {
        output: formatToolCallOutput(callResult),
        toolsDiscovered,
      };
    }

    return {
      output: `Connected MCP (${toolsDiscovered.length} tools: ${toolsDiscovered.slice(0, 8).join(', ')})`,
      toolsDiscovered,
    };
  } finally {
    await client.close().catch(() => {});
  }
}
