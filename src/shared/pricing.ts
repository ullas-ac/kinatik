/**
 * Client- and server-safe USD pricing estimator for LLM inference calls.
 *
 * Distinguishes three pricing states so free/self-hosted models (e.g. NVIDIA NIM
 * free endpoints, Ollama, localhost servers) and unrecognized custom models never
 * fabricate synthetic dollar amounts while still reporting granular token counts.
 */

export type PricingStatus = 'metered' | 'free' | 'unknown';

export interface ModelPricingEstimate {
  /** Total estimated cost in USD, or null when pricing rates are unknown for a custom model. */
  costUsd: number | null;
  /** Input price per 1M tokens in USD when metered or free; null when unknown. */
  inputRatePer1M: number | null;
  /** Output price per 1M tokens in USD when metered or free; null when unknown. */
  outputRatePer1M: number | null;
  /** Whether the endpoint is metered with known vendor rates, known free, or unpriced/unknown. */
  pricingStatus: PricingStatus;
}

interface PricingRule {
  match: RegExp;
  inputPer1M: number;
  outputPer1M: number;
}

/**
 * Known vendor token rates (USD per 1M tokens), ordered from most specific to most general.
 */
const VENDOR_PRICING_RULES: PricingRule[] = [
  // OpenAI
  { match: /^gpt-4\.1-nano/i, inputPer1M: 0.1, outputPer1M: 0.4 },
  { match: /^gpt-4\.1-mini/i, inputPer1M: 0.4, outputPer1M: 1.6 },
  { match: /^gpt-4\.1/i, inputPer1M: 2.0, outputPer1M: 8.0 },
  { match: /^gpt-4o-mini/i, inputPer1M: 0.15, outputPer1M: 0.6 },
  { match: /^gpt-4o/i, inputPer1M: 2.5, outputPer1M: 10.0 },
  { match: /^o3-mini/i, inputPer1M: 1.1, outputPer1M: 4.4 },
  { match: /^o4-mini/i, inputPer1M: 1.1, outputPer1M: 4.4 },
  { match: /^o3/i, inputPer1M: 2.0, outputPer1M: 8.0 },
  { match: /^gpt-5/i, inputPer1M: 1.25, outputPer1M: 10.0 },

  // Google Gemini
  { match: /gemini-2\.5-pro/i, inputPer1M: 1.25, outputPer1M: 10.0 },
  { match: /gemini-2\.5-flash-lite/i, inputPer1M: 0.075, outputPer1M: 0.3 },
  { match: /gemini-2\.5-flash/i, inputPer1M: 0.15, outputPer1M: 0.6 },
  { match: /gemini-2\.0-flash-lite/i, inputPer1M: 0.075, outputPer1M: 0.3 },
  { match: /gemini-2\.0-flash/i, inputPer1M: 0.1, outputPer1M: 0.4 },
  { match: /gemini-1\.5-pro/i, inputPer1M: 1.25, outputPer1M: 5.0 },
  { match: /gemini-1\.5-flash/i, inputPer1M: 0.075, outputPer1M: 0.3 },

  // Anthropic Claude
  { match: /claude-(3-5|3\.5|3-7|3\.7|4|4-5|4\.5|sonnet-4).*sonnet|claude-sonnet/i, inputPer1M: 3.0, outputPer1M: 15.0 },
  { match: /claude-(3-5|3\.5|4|4-5|4\.5).*haiku|claude-haiku/i, inputPer1M: 0.8, outputPer1M: 4.0 },
  { match: /claude-(3|4).*opus|claude-opus/i, inputPer1M: 15.0, outputPer1M: 75.0 },
];

/**
 * Estimates the USD cost for an inference call given provider, model slug, endpoint, and tokens.
 *
 * Free endpoints (local Ollama, localhost servers, dry-run, NVIDIA NIM developer endpoint)
 * explicitly resolve to `$0.00` with `pricingStatus: 'free'`. Unmatched custom model slugs return
 * `costUsd: null` and `pricingStatus: 'unknown'` rather than inventing synthetic fallback pricing.
 *
 * @param params Inference metadata and token counts
 * @returns Cost estimate and pricing classification
 */
export function estimateModelCostUsd(params: {
  provider?: string;
  model?: string;
  baseUrl?: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
}): ModelPricingEstimate {
  const model = (params.model ?? '').trim();
  const provider = (params.provider ?? '').trim().toLowerCase();
  const baseUrl = (params.baseUrl ?? '').trim().toLowerCase();

  const isLocalOrFreeEndpoint =
    provider === 'ollama' ||
    model === 'dry-run' ||
    baseUrl.includes('127.0.0.1') ||
    baseUrl.includes('localhost') ||
    baseUrl.includes('integrate.api.nvidia.com') ||
    // NVIDIA hosted Nemotron free-tier slugs when routed through NVIDIA NIM or custom provider
    (provider === 'custom' && model.toLowerCase().startsWith('nvidia/'));

  if (isLocalOrFreeEndpoint) {
    return {
      costUsd: 0,
      inputRatePer1M: 0,
      outputRatePer1M: 0,
      pricingStatus: 'free',
    };
  }

  const rule = VENDOR_PRICING_RULES.find((r) => r.match.test(model));
  if (!rule) {
    return {
      costUsd: null,
      inputRatePer1M: null,
      outputRatePer1M: null,
      pricingStatus: 'unknown',
    };
  }

  // Discount cached prompt tokens to 25% of standard input rate when providers report cache hits.
  const cachedTokens = Math.max(0, Math.min(params.cachedTokens ?? 0, params.inputTokens));
  const uncachedInputTokens = Math.max(0, params.inputTokens - cachedTokens);
  const inputCost =
    (uncachedInputTokens / 1_000_000) * rule.inputPer1M +
    (cachedTokens / 1_000_000) * (rule.inputPer1M * 0.25);
  const outputCost = (Math.max(0, params.outputTokens) / 1_000_000) * rule.outputPer1M;
  const totalCost = Math.round((inputCost + outputCost) * 1_000_000) / 1_000_000;

  return {
    costUsd: totalCost,
    inputRatePer1M: rule.inputPer1M,
    outputRatePer1M: rule.outputPer1M,
    pricingStatus: 'metered',
  };
}

export interface StepTelemetryLike {
  tokensUsed: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  costUsd?: number | null;
  pricingStatus?: PricingStatus;
}

export interface RunTelemetryRollup {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalReasoningTokens: number;
  totalTokens: number;
  totalCostUsd: number | null;
  pricingStatus: 'metered' | 'free' | 'unknown' | 'mixed';
}

/**
 * Aggregate per-step token splits and honest billing totals for a single workflow run.
 */
export function rollupRunTelemetry(steps: StepTelemetryLike[]): RunTelemetryRollup {
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let totalReasoningTokens = 0;
  let totalTokens = 0;
  let meteredCost = 0;
  let meteredCount = 0;
  let freeCount = 0;
  let unknownCount = 0;

  for (const s of steps) {
    totalInputTokens += s.inputTokens ?? 0;
    totalOutputTokens += s.outputTokens ?? 0;
    totalCachedTokens += s.cachedTokens ?? 0;
    totalReasoningTokens += s.reasoningTokens ?? 0;
    totalTokens += s.tokensUsed ?? 0;

    if (s.pricingStatus === 'metered' && typeof s.costUsd === 'number') {
      meteredCost += s.costUsd;
      meteredCount += 1;
    } else if (s.pricingStatus === 'free') {
      freeCount += 1;
    } else if (s.pricingStatus === 'unknown' || (s.tokensUsed > 0 && s.costUsd == null)) {
      unknownCount += 1;
    }
  }

  let pricingStatus: RunTelemetryRollup['pricingStatus'] = 'free';
  let totalCostUsd: number | null = 0;

  if (meteredCount > 0 && freeCount === 0 && unknownCount === 0) {
    pricingStatus = 'metered';
    totalCostUsd = Math.round(meteredCost * 1_000_000) / 1_000_000;
  } else if (meteredCount === 0 && unknownCount > 0 && freeCount === 0) {
    pricingStatus = 'unknown';
    totalCostUsd = null;
  } else if (meteredCount === 0 && unknownCount === 0) {
    pricingStatus = 'free';
    totalCostUsd = 0;
  } else {
    pricingStatus = 'mixed';
    totalCostUsd = meteredCount > 0 ? Math.round(meteredCost * 1_000_000) / 1_000_000 : 0;
  }

  return {
    totalInputTokens,
    totalOutputTokens,
    totalCachedTokens,
    totalReasoningTokens,
    totalTokens,
    totalCostUsd,
    pricingStatus,
  };
}
