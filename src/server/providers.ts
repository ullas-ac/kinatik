import { ProviderConfig, ProviderKind } from '../shared/types.js';
import { AgentToolDef } from './mcpClient.js';

export interface LlmInvokeOptions {
  provider: ProviderConfig;
  systemPrompt: string;
  userPrompt: string;
  apiKeyOverride?: string;
  modelOverride?: string;
  tools?: AgentToolDef[];
  onToolCall?: (name: string, args: Record<string, unknown>) => Promise<string>;
  maxTurns?: number;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  dryRun?: boolean;
}

export interface ToolCallTrace {
  name: string;
  args: Record<string, unknown>;
  result: string;
}

export interface LlmInvokeResult {
  text: string;
  tokensUsed: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  model: string;
  turns: number;
  toolCallsMade?: ToolCallTrace[];
}

const MAX_AGENT_TURNS = 8;

/**
 * Sanitize MCP JSON Schema objects to Gemini's OpenAPI-subset `Schema` allowlist.
 * Drops unsupported JSON Schema fields (such as `exclusiveMinimum`, `additionalProperties`, `$schema`)
 * so MCP servers generated with Zod/AJV never fail Gemini `INVALID_ARGUMENT` validation.
 */
export function sanitizeSchemaForGemini(node: unknown): Record<string, unknown> {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    return { type: 'object', properties: {} };
  }
  const obj = node as Record<string, unknown>;

  // Flatten simple nullable/union schemas (e.g. Zod `anyOf: [{ type: 'string' }, { type: 'null' }]`).
  const variants = Array.isArray(obj.anyOf)
    ? obj.anyOf
    : Array.isArray(obj.oneOf)
      ? obj.oneOf
      : null;
  if (variants && variants.length > 0 && !obj.type) {
    const firstNonNull = variants.find(
      (v) => v && typeof v === 'object' && (v as { type?: unknown }).type !== 'null'
    );
    if (firstNonNull && typeof firstNonNull === 'object') {
      return sanitizeSchemaForGemini({
        ...(firstNonNull as Record<string, unknown>),
        ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
      });
    }
  }

  const out: Record<string, unknown> = {};
  if (typeof obj.description === 'string') {
    const desc = obj.description.replace(/\s+/g, ' ').trim();
    out.description = desc.length <= 100 ? desc : `${desc.slice(0, 99).trimEnd()}…`;
  }
  if (typeof obj.format === 'string') out.format = obj.format;
  if (typeof obj.nullable === 'boolean') out.nullable = obj.nullable;

  if (Array.isArray(obj.enum)) {
    const scalarEnums = obj.enum.filter((e) => typeof e === 'string' || typeof e === 'number' || typeof e === 'boolean');
    if (scalarEnums.length > 0) out.enum = scalarEnums.map(String);
  }

  if (typeof obj.minimum === 'number') {
    out.minimum = obj.minimum;
  } else if (typeof obj.exclusiveMinimum === 'number') {
    out.minimum = obj.exclusiveMinimum;
  }
  if (typeof obj.maximum === 'number') {
    out.maximum = obj.maximum;
  } else if (typeof obj.exclusiveMaximum === 'number') {
    out.maximum = obj.exclusiveMaximum;
  }

  let resolvedType = Array.isArray(obj.type)
    ? String(obj.type.find((t) => t !== 'null') || 'string')
    : typeof obj.type === 'string'
      ? obj.type
      : obj.properties
        ? 'object'
        : obj.items
          ? 'array'
          : 'string';

  if (!['object', 'array', 'string', 'number', 'integer', 'boolean'].includes(resolvedType)) {
    resolvedType = 'string';
  }
  out.type = resolvedType;

  if (resolvedType === 'object') {
    const rawProps =
      obj.properties && typeof obj.properties === 'object' && !Array.isArray(obj.properties)
        ? (obj.properties as Record<string, unknown>)
        : {};
    const cleanProps: Record<string, unknown> = {};
    for (const [propKey, propSchema] of Object.entries(rawProps)) {
      cleanProps[propKey] = sanitizeSchemaForGemini(propSchema);
    }
    out.properties = cleanProps;

    if (Array.isArray(obj.required)) {
      const validReq = obj.required.filter((r): r is string => typeof r === 'string' && r in cleanProps);
      if (validReq.length > 0) out.required = validReq;
    }
  } else if (resolvedType === 'array') {
    out.items = obj.items ? sanitizeSchemaForGemini(obj.items) : { type: 'string' };
  }

  return out;
}

/**
 * Invoke any configured AI provider (OpenAI, Anthropic, Gemini, Ollama, OpenRouter, or custom OpenAI-compatible)
 * with an optional multi-turn MCP tool-calling loop.
 */
export async function invokeLlm(opts: LlmInvokeOptions): Promise<LlmInvokeResult> {
  const { provider, systemPrompt, userPrompt, apiKeyOverride, modelOverride, tools, onToolCall, signal, dryRun } =
    opts;
  const model = modelOverride?.trim() || provider.model;
  const apiKey = apiKeyOverride?.trim() || provider.apiKey.trim();

  if (dryRun) {
    const text = `[Dry-Run · ${provider.name}/${model}] Processed input (${userPrompt.slice(0, 120)}${
      userPrompt.length > 120 ? '...' : ''
    })`;
    const inputTokens = Math.max(16, Math.ceil((systemPrompt.length + userPrompt.length) / 4));
    const outputTokens = Math.max(8, Math.ceil(text.length / 4));
    return {
      text,
      tokensUsed: inputTokens + outputTokens,
      inputTokens,
      outputTokens,
      cachedTokens: 0,
      reasoningTokens: 0,
      model,
      turns: 1,
    };
  }

  const requiresKey = provider.kind !== 'ollama' && provider.kind !== 'custom';
  if (requiresKey && !apiKey) {
    throw new Error(
      `Missing API key for provider '${provider.name}'. Add one in Account -> AI Models.`
    );
  }

  if (provider.kind === 'anthropic') {
    return invokeAnthropic({
      baseUrl: provider.baseUrl,
      apiKey,
      model,
      systemPrompt,
      userPrompt,
      tools,
      onToolCall,
      maxTurns: opts.maxTurns,
      temperature: opts.temperature,
      topP: opts.topP,
      maxOutputTokens: opts.maxOutputTokens,
      signal,
    });
  }

  if (provider.kind === 'gemini') {
    return invokeGemini({
      baseUrl: provider.baseUrl,
      apiKey,
      model,
      systemPrompt,
      userPrompt,
      tools,
      onToolCall,
      maxTurns: opts.maxTurns,
      temperature: opts.temperature,
      topP: opts.topP,
      maxOutputTokens: opts.maxOutputTokens,
      signal,
    });
  }

  return invokeOpenAiCompatible({
    baseUrl: provider.baseUrl,
    apiKey,
    model,
    systemPrompt,
    userPrompt,
    tools,
    onToolCall,
    maxTurns: opts.maxTurns,
    temperature: opts.temperature,
    topP: opts.topP,
    maxOutputTokens: opts.maxOutputTokens,
    signal,
  });
}

async function invokeOpenAiCompatible(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  tools?: AgentToolDef[];
  onToolCall?: (name: string, args: Record<string, unknown>) => Promise<string>;
  maxTurns?: number;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}): Promise<LlmInvokeResult> {
  // Normalize accidental /chat/completions suffix so both .../v1 and .../v1/chat/completions work.
  const normalizedBase = params.baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  const endpoint = `${normalizedBase}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.apiKey) {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }

  const messages: Array<Record<string, unknown>> = [
    ...(params.systemPrompt ? [{ role: 'system', content: params.systemPrompt }] : []),
    { role: 'user', content: params.userPrompt },
  ];

  const openAiTools =
    params.tools && params.tools.length > 0 && params.onToolCall
      ? params.tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.inputSchema,
          },
        }))
      : undefined;

  let totalTokens = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let totalReasoningTokens = 0;
  let lastModel = params.model;
  let turnsExecuted = 0;
  const toolCallsMade: ToolCallTrace[] = [];

  const turnCap = Math.max(1, Math.min(20, params.maxTurns ?? MAX_AGENT_TURNS));
  for (let turn = 0; turn < turnCap; turn += 1) {
    turnsExecuted += 1;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        messages,
        ...(openAiTools ? { tools: openAiTools, tool_choice: 'auto' } : {}),
        temperature: params.temperature !== undefined ? Math.max(0, Math.min(2, params.temperature)) : 0.2,
        ...(params.topP !== undefined ? { top_p: Math.max(0.01, Math.min(1, params.topP)) } : {}),
        ...(params.maxOutputTokens !== undefined
          ? { max_tokens: Math.max(1, Math.min(32768, Math.round(params.maxOutputTokens))) }
          : {}),
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (res.status === 404) {
        throw new Error(
          `Provider HTTP 404: Endpoint or Model ID '${params.model}' not found at ${endpoint}. Verify Base URL and exact model slug (e.g. nvidia/nemotron-3-ultra-550b-a55b).`
        );
      }
      throw new Error(`Provider HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          role?: string;
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            type?: string;
            function: { name: string; arguments?: string };
          }>;
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
        completion_tokens_details?: { reasoning_tokens?: number };
      };
      model?: string;
    };

    lastModel = data.model ?? params.model;
    const turnIn = data.usage?.prompt_tokens ?? 0;
    const turnOut = data.usage?.completion_tokens ?? 0;
    const turnCached = data.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    const turnReasoning = data.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
    const turnTotal = data.usage?.total_tokens ?? turnIn + turnOut;
    totalInputTokens += turnIn;
    totalOutputTokens += turnOut;
    totalCachedTokens += turnCached;
    totalReasoningTokens += turnReasoning;
    totalTokens += turnTotal;

    const msg = data.choices?.[0]?.message;
    const calls = msg?.tool_calls ?? [];

    if (calls.length === 0 || !params.onToolCall) {
      const text = msg?.content ?? '';
      const fallbackIn = Math.ceil((params.systemPrompt.length + params.userPrompt.length) / 4);
      const fallbackOut = Math.ceil(text.length / 4);
      const inputTokens = totalInputTokens || (totalTokens ? 0 : fallbackIn);
      const outputTokens = totalOutputTokens || (totalTokens ? 0 : fallbackOut);
      return {
        text,
        tokensUsed: totalTokens || inputTokens + outputTokens,
        inputTokens,
        outputTokens,
        cachedTokens: totalCachedTokens,
        reasoningTokens: totalReasoningTokens,
        model: lastModel,
        turns: turnsExecuted,
        toolCallsMade,
      };
    }

    messages.push({
      role: 'assistant',
      content: msg?.content ?? null,
      tool_calls: calls,
    });

    for (const tc of calls) {
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
      } catch {
        parsedArgs = {};
      }
      const result = await params.onToolCall(tc.function.name, parsedArgs);
      toolCallsMade.push({ name: tc.function.name, args: parsedArgs, result });
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: result,
      });
    }
  }

  return {
    text: `Completed ${toolCallsMade.length} tool call(s).`,
    tokensUsed: totalTokens || totalInputTokens + totalOutputTokens,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    cachedTokens: totalCachedTokens,
    reasoningTokens: totalReasoningTokens,
    model: lastModel,
    turns: turnsExecuted,
    toolCallsMade,
  };
}

async function invokeAnthropic(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  tools?: AgentToolDef[];
  onToolCall?: (name: string, args: Record<string, unknown>) => Promise<string>;
  maxTurns?: number;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}): Promise<LlmInvokeResult> {
  const endpoint = `${params.baseUrl.replace(/\/+$/, '')}/messages`;
  const messages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [
    { role: 'user', content: params.userPrompt },
  ];
  const anthropicTools =
    params.tools && params.tools.length > 0 && params.onToolCall
      ? params.tools.map((t, idx, arr) => ({
          name: t.name,
          description: t.description,
          input_schema: t.inputSchema,
          // Pin ephemeral prompt cache breakpoint on the tool block so multi-turn calls reuse schemas.
          ...(idx === arr.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
        }))
      : undefined;

  const systemBlocks = params.systemPrompt
    ? [{ type: 'text', text: params.systemPrompt, cache_control: { type: 'ephemeral' } }]
    : undefined;

  let totalTokens = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let lastModel = params.model;
  let turnsExecuted = 0;
  const toolCallsMade: ToolCallTrace[] = [];

  const turnCap = Math.max(1, Math.min(20, params.maxTurns ?? MAX_AGENT_TURNS));
  for (let turn = 0; turn < turnCap; turn += 1) {
    turnsExecuted += 1;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': params.apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        max_tokens: params.maxOutputTokens !== undefined ? Math.max(1, Math.min(32768, Math.round(params.maxOutputTokens))) : 2048,
        // Anthropic rejects specifying both temperature and top_p together; prefer explicit temperature when both are provided.
        ...(params.temperature !== undefined
          ? { temperature: Math.max(0, Math.min(1, params.temperature)) }
          : params.topP !== undefined
            ? { top_p: Math.max(0.01, Math.min(1, params.topP)) }
            : {}),
        ...(systemBlocks ? { system: systemBlocks } : {}),
        ...(anthropicTools ? { tools: anthropicTools } : {}),
        messages,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Anthropic HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
      };
      model?: string;
    };

    lastModel = data.model ?? params.model;
    // Anthropic reports cached read/write tokens separately from uncached `input_tokens`;
    // normalize total prompt input so `inputTokens >= cachedTokens` across all providers.
    const turnCached = data.usage?.cache_read_input_tokens ?? 0;
    const turnIn =
      (data.usage?.input_tokens ?? 0) +
      turnCached +
      (data.usage?.cache_creation_input_tokens ?? 0);
    const turnOut = data.usage?.output_tokens ?? 0;
    totalInputTokens += turnIn;
    totalOutputTokens += turnOut;
    totalCachedTokens += turnCached;
    totalTokens += turnIn + turnOut;

    const blocks = data.content ?? [];
    const toolUses = blocks.filter((b) => b.type === 'tool_use' && b.id && b.name);

    if (toolUses.length === 0 || !params.onToolCall) {
      const text = blocks
        .filter((c) => c.type === 'text' && c.text)
        .map((c) => c.text)
        .join('\n');
      return {
        text,
        tokensUsed: totalTokens,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        cachedTokens: totalCachedTokens,
        reasoningTokens: 0,
        model: lastModel,
        turns: turnsExecuted,
        toolCallsMade,
      };
    }

    messages.push({ role: 'assistant', content: blocks });
    const resultBlocks: Array<{ type: 'tool_result'; tool_use_id: string; content: string }> = [];
    for (const tu of toolUses) {
      const args = tu.input ?? {};
      const result = await params.onToolCall(tu.name!, args);
      toolCallsMade.push({ name: tu.name!, args, result });
      resultBlocks.push({ type: 'tool_result', tool_use_id: tu.id!, content: result });
    }
    messages.push({ role: 'user', content: resultBlocks });
  }

  return {
    text: `Completed ${toolCallsMade.length} tool call(s).`,
    tokensUsed: totalTokens,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    cachedTokens: totalCachedTokens,
    reasoningTokens: 0,
    model: lastModel,
    turns: turnsExecuted,
    toolCallsMade,
  };
}

async function invokeGemini(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  tools?: AgentToolDef[];
  onToolCall?: (name: string, args: Record<string, unknown>) => Promise<string>;
  maxTurns?: number;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}): Promise<LlmInvokeResult> {
  const base = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${base}/models/${encodeURIComponent(params.model)}:generateContent`;

  const contents: Array<{ role: 'user' | 'model'; parts: unknown[] }> = [
    { role: 'user', parts: [{ text: params.userPrompt }] },
  ];

  const geminiTools =
    params.tools && params.tools.length > 0 && params.onToolCall
      ? [
          {
            functionDeclarations: params.tools.map((t) => ({
              name: t.name,
              description: t.description,
              parameters: sanitizeSchemaForGemini(t.inputSchema),
            })),
          },
        ]
      : undefined;

  let totalTokens = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let totalReasoningTokens = 0;
  let turnsExecuted = 0;
  const toolCallsMade: ToolCallTrace[] = [];

  const turnCap = Math.max(1, Math.min(20, params.maxTurns ?? MAX_AGENT_TURNS));
  for (let turn = 0; turn < turnCap; turn += 1) {
    turnsExecuted += 1;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      signal: params.signal,
      body: JSON.stringify({
        ...(params.systemPrompt ? { systemInstruction: { parts: [{ text: params.systemPrompt }] } } : {}),
        ...(geminiTools ? { tools: geminiTools } : {}),
        ...(params.temperature !== undefined || params.topP !== undefined || params.maxOutputTokens !== undefined
          ? {
              generationConfig: {
                ...(params.temperature !== undefined ? { temperature: Math.max(0, Math.min(2, params.temperature)) } : {}),
                ...(params.topP !== undefined ? { topP: Math.max(0.01, Math.min(1, params.topP)) } : {}),
                ...(params.maxOutputTokens !== undefined
                  ? { maxOutputTokens: Math.max(1, Math.min(32768, Math.round(params.maxOutputTokens))) }
                  : {}),
              },
            }
          : {}),
        contents,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          role?: string;
          parts?: Array<{
            text?: string;
            functionCall?: { name: string; args?: Record<string, unknown> };
            thoughtSignature?: string;
          }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        cachedContentTokenCount?: number;
        thoughtsTokenCount?: number;
        totalTokenCount?: number;
      };
    };

    const turnIn = data.usageMetadata?.promptTokenCount ?? 0;
    const turnOut = data.usageMetadata?.candidatesTokenCount ?? 0;
    const turnCached = data.usageMetadata?.cachedContentTokenCount ?? 0;
    const turnReasoning = data.usageMetadata?.thoughtsTokenCount ?? 0;
    // Gemini `totalTokenCount` may include `thoughtsTokenCount` beyond `candidatesTokenCount`.
    const turnTotal = data.usageMetadata?.totalTokenCount ?? turnIn + turnOut + turnReasoning;
    totalInputTokens += turnIn;
    totalOutputTokens += turnOut;
    totalCachedTokens += turnCached;
    totalReasoningTokens += turnReasoning;
    totalTokens += turnTotal;

    const modelParts = data.candidates?.[0]?.content?.parts ?? [];
    const fnCalls = modelParts.filter((p) => p.functionCall && p.functionCall.name);

    if (fnCalls.length === 0 || !params.onToolCall) {
      const text = modelParts.map((p) => p.text ?? '').join('');
      const fallbackIn = Math.ceil((params.systemPrompt.length + params.userPrompt.length) / 4);
      const fallbackOut = Math.ceil(text.length / 4);
      const inputTokens = totalInputTokens || (totalTokens ? 0 : fallbackIn);
      const outputTokens = totalOutputTokens || (totalTokens ? 0 : fallbackOut);
      return {
        text,
        tokensUsed: totalTokens || inputTokens + outputTokens,
        inputTokens,
        outputTokens,
        cachedTokens: totalCachedTokens,
        reasoningTokens: totalReasoningTokens,
        model: params.model,
        turns: turnsExecuted,
        toolCallsMade,
      };
    }

    // Echo exact model parts back (preserving Gemini 2.5 thoughtSignature when present).
    contents.push({ role: 'model', parts: modelParts });
    const responseParts: unknown[] = [];
    for (const part of fnCalls) {
      const name = part.functionCall!.name;
      const args = part.functionCall!.args ?? {};
      const result = await params.onToolCall(name, args);
      toolCallsMade.push({ name, args, result });
      responseParts.push({
        functionResponse: {
          name,
          response: { result },
        },
      });
    }
    contents.push({ role: 'user', parts: responseParts });
  }

  return {
    text: `Completed ${toolCallsMade.length} tool call(s).`,
    tokensUsed: totalTokens || totalInputTokens + totalOutputTokens + totalReasoningTokens,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    cachedTokens: totalCachedTokens,
    reasoningTokens: totalReasoningTokens,
    model: params.model,
    turns: turnsExecuted,
    toolCallsMade,
  };
}

/**
 * Thrown when the configured AI provider or model does not expose an image-generation endpoint.
 */
export class ImageGenerationUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageGenerationUnsupportedError';
  }
}

export interface GenerateImageOptions {
  provider: ProviderConfig;
  prompt: string;
  apiKeyOverride?: string;
  modelOverride?: string;
  signal?: AbortSignal;
  dryRun?: boolean;
}

export interface GenerateImageResult {
  buffer: Buffer;
  mimeType: string;
  model: string;
}

/**
 * Generate a real AI raster image using the Agent's configured provider.
 * Supports Google Gemini (`*-image*` / `imagen-*`), OpenAI (`gpt-image-1` / `dall-e-3`),
 * OpenRouter image modalities, and custom endpoints exposing `/images/generations`.
 *
 * @throws ImageGenerationUnsupportedError when the provider/model cannot generate images.
 */
export async function generateImageWithProvider(opts: GenerateImageOptions): Promise<GenerateImageResult> {
  const { provider, prompt, apiKeyOverride, modelOverride, signal, dryRun } = opts;
  const activeModel = modelOverride?.trim() || provider.model;
  const apiKey = apiKeyOverride?.trim() || provider.apiKey.trim();

  if (dryRun) {
    // 1x1 transparent PNG stub for offline dry-run verification without external API calls.
    const stubPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64'
    );
    return { buffer: stubPng, mimeType: 'image/png', model: activeModel };
  }

  if (provider.kind === 'anthropic' || provider.kind === 'ollama') {
    throw new ImageGenerationUnsupportedError(
      `Provider '${provider.name}' (${provider.kind}/${activeModel}) does not support AI image generation.`
    );
  }

  if (provider.kind !== 'custom' && !apiKey) {
    throw new ImageGenerationUnsupportedError(
      `Missing API key for provider '${provider.name}'.`
    );
  }

  if (provider.kind === 'gemini') {
    const base = provider.baseUrl.replace(/\/+$/, '');
    const candidates = /imagen|image/i.test(activeModel)
      ? [activeModel]
      : ['gemini-2.5-flash-image', 'gemini-2.0-flash-exp-image-generation', 'imagen-3.0-generate-002'];

    let lastStatus = 0;
    let lastErr = '';
    for (const candidate of candidates) {
      if (candidate.toLowerCase().startsWith('imagen')) {
        const res = await fetch(`${base}/models/${encodeURIComponent(candidate)}:predict`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          signal,
          body: JSON.stringify({ instances: [{ prompt }], parameters: { sampleCount: 1 } }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
          };
          const pred = data.predictions?.find((p) => p.bytesBase64Encoded);
          if (pred?.bytesBase64Encoded) {
            return {
              buffer: Buffer.from(pred.bytesBase64Encoded, 'base64'),
              mimeType: pred.mimeType || 'image/png',
              model: candidate,
            };
          }
        } else {
          lastStatus = res.status;
          lastErr = await res.text().catch(() => '');
        }
        continue;
      }

      const res = await fetch(`${base}/models/${encodeURIComponent(candidate)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
            };
          }>;
        };
        const imgPart = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
        if (imgPart?.inlineData?.data) {
          return {
            buffer: Buffer.from(imgPart.inlineData.data, 'base64'),
            mimeType: imgPart.inlineData.mimeType || 'image/png',
            model: candidate,
          };
        }
      } else {
        lastStatus = res.status;
        lastErr = await res.text().catch(() => '');
      }
    }

    throw new ImageGenerationUnsupportedError(
      `Gemini provider '${provider.name}' could not generate an image (HTTP ${lastStatus || 400}: ${lastErr.slice(0, 180)}).`
    );
  }

  const normalizedBase = provider.baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  // Try OpenRouter native image modalities when using an image-capable OpenRouter model.
  if (provider.kind === 'openrouter') {
    const res = await fetch(`${normalizedBase}/chat/completions`, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: activeModel,
        messages: [{ role: 'user', content: prompt }],
        modalities: ['image', 'text'],
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        choices?: Array<{
          message?: { images?: Array<{ image_url?: { url?: string } }> };
        }>;
      };
      const dataUrl = data.choices?.[0]?.message?.images?.[0]?.image_url?.url;
      if (dataUrl && dataUrl.startsWith('data:')) {
        const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
        if (match) {
          return { buffer: Buffer.from(match[2], 'base64'), mimeType: match[1], model: activeModel };
        }
      }
    }
    throw new ImageGenerationUnsupportedError(
      `OpenRouter model '${activeModel}' does not support image generation.`
    );
  }

  // OpenAI or custom OpenAI-compatible `/images/generations` endpoints.
  const openAiModels =
    provider.kind === 'openai'
      ? /gpt-image|dall-e/i.test(activeModel)
        ? [activeModel]
        : ['gpt-image-1', 'dall-e-3']
      : [activeModel];

  let lastStatus = 0;
  let lastErr = '';
  for (const imgModel of openAiModels) {
    const bodyPayload: Record<string, unknown> = {
      model: imgModel,
      prompt,
      n: 1,
      size: '1024x1024',
    };
    if (!imgModel.toLowerCase().startsWith('gpt-image')) {
      bodyPayload.response_format = 'b64_json';
    }
    const res = await fetch(`${normalizedBase}/images/generations`, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify(bodyPayload),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        data?: Array<{ b64_json?: string; url?: string }>;
      };
      const first = data.data?.[0];
      if (first?.b64_json) {
        return { buffer: Buffer.from(first.b64_json, 'base64'), mimeType: 'image/png', model: imgModel };
      }
      if (first?.url) {
        const imgRes = await fetch(first.url, { signal });
        if (imgRes.ok) {
          const arrayBuffer = await imgRes.arrayBuffer();
          return {
            buffer: Buffer.from(arrayBuffer),
            mimeType: imgRes.headers.get('content-type') || 'image/png',
            model: imgModel,
          };
        }
      }
    } else {
      lastStatus = res.status;
      lastErr = await res.text().catch(() => '');
    }
  }

  throw new ImageGenerationUnsupportedError(
    `Provider '${provider.name}' (${provider.kind}/${activeModel}) does not support AI image generation (HTTP ${lastStatus || 404}${lastErr ? `: ${lastErr.slice(0, 140)}` : ''}).`
  );
}

/**
 * Fetch live available model IDs from an OpenAI-compatible or Gemini endpoint
 * so users can select exact vendor slugs (e.g. NVIDIA NIM org/model IDs) without guessing.
 */
export async function fetchProviderModels(params: {
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
}): Promise<string[]> {
  if (params.kind === 'anthropic') {
    return ['claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest', 'claude-sonnet-4-20250514'];
  }

  const base = params.baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  if (params.kind === 'gemini') {
    const resp = await fetch(`${base}/models?key=${encodeURIComponent(params.apiKey)}`);
    if (!resp.ok) throw new Error(`Gemini models HTTP ${resp.status}`);
    const data = (await resp.json()) as { models?: Array<{ name?: string }> };
    return (data.models ?? [])
      .map((m) => (m.name || '').replace(/^models\//, ''))
      .filter(Boolean)
      .sort();
  }

  const headers: Record<string, string> = {};
  if (params.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }
  const resp = await fetch(`${base}/models`, { headers });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Models HTTP ${resp.status}: ${txt.slice(0, 200)}`);
  }
  const json = (await resp.json()) as { data?: Array<{ id?: string }> };
  return (json.data ?? [])
    .map((m) => m.id || '')
    .filter(Boolean)
    .sort();
}
