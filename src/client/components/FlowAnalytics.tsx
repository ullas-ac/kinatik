import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Layers,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExecutionRun, ExecutionStepTrace, FlowAnalytics as FlowAnalyticsData } from '../../shared/types';
import { api } from '../api';

interface FlowAnalyticsProps {
  flowId: string;
  latestRun: ExecutionRun | null;
  canEdit: boolean;
  onOpenEditor: () => void;
  onRunOneShot: () => void;
}

function formatNum(n: number | undefined | null): string {
  return (n ?? 0).toLocaleString();
}

function formatMs(ms: number): string {
  if (!ms) return '0ms';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function StepStatusPill({ status }: { status: ExecutionStepTrace['status'] }) {
  const styles: Record<ExecutionStepTrace['status'], string> = {
    completed: 'border-emerald-500/30 bg-emerald-500/10 text-[var(--kn-success)]',
    running: 'border-amber-500/30 bg-amber-500/10 text-[var(--kn-warning)]',
    error: 'border-red-500/30 bg-red-500/10 text-[var(--kn-error)]',
    pending: 'border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)]',
    skipped: 'border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)]',
  };
  return (
    <span className={`inline-flex px-1.5 py-0.5 rounded border font-mono text-[10px] uppercase ${styles[status]}`}>
      {status}
    </span>
  );
}

/**
 * Per-workflow token telemetry dashboard embedded inside Studio.
 * Designed around individual run inspection so users can compare run-to-run variance
 * and inspect exact Input / Output / Cached / Reasoning / Total tokens per agent without synthetic pricing.
 */
export function FlowAnalytics({ flowId, latestRun, canEdit, onOpenEditor, onRunOneShot }: FlowAnalyticsProps) {
  const [data, setData] = useState<FlowAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Default to inspecting an individual run ('latest' on load, or a specific run ID); 'all' switches to flow aggregate.
  const [selectedRunId, setSelectedRunId] = useState<string>('latest');
  const [hoverRunId, setHoverRunId] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getFlowAnalytics(flowId);
      setData(res.analytics);
      setSelectedRunId((curr) => {
        if (curr === 'all') return 'all';
        if (curr !== 'latest' && res.analytics.recentRuns.some((r) => r.id === curr)) return curr;
        return res.analytics.recentRuns[0]?.id ?? 'all';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [flowId]);

  useEffect(() => {
    setSelectedRunId('latest');
    void loadAnalytics();
  }, [loadAnalytics]);

  // Refresh telemetry automatically when a live or background run completes.
  useEffect(() => {
    if (
      latestRun &&
      latestRun.flowId === flowId &&
      (latestRun.status === 'completed' || latestRun.status === 'error' || latestRun.status === 'stopped')
    ) {
      setSelectedRunId(latestRun.id);
      void loadAnalytics();
    }
  }, [flowId, latestRun, loadAnalytics]);

  const runsChronological = useMemo(() => {
    if (!data) return [];
    // Show up to the latest 20 runs ordered oldest -> newest for left-to-right timeline comparison.
    return [...data.recentRuns].slice(0, 20).reverse();
  }, [data]);

  const activeSelectedRun = useMemo(() => {
    if (!data || selectedRunId === 'all') return null;
    if (selectedRunId === 'latest') return data.recentRuns[0] ?? null;
    return data.recentRuns.find((r) => r.id === selectedRunId) ?? data.recentRuns[0] ?? null;
  }, [data, selectedRunId]);

  // Compute scoped metrics for either the selected individual run or the All Runs aggregate.
  const scoped = useMemo(() => {
    if (!data) return null;

    if (activeSelectedRun) {
      const steps = activeSelectedRun.steps;
      const inputTokens = activeSelectedRun.totalInputTokens ?? steps.reduce((s, x) => s + (x.inputTokens ?? 0), 0);
      const outputTokens = activeSelectedRun.totalOutputTokens ?? steps.reduce((s, x) => s + (x.outputTokens ?? 0), 0);
      const cachedTokens = activeSelectedRun.totalCachedTokens ?? steps.reduce((s, x) => s + (x.cachedTokens ?? 0), 0);
      const reasoningTokens =
        activeSelectedRun.totalReasoningTokens ?? steps.reduce((s, x) => s + (x.reasoningTokens ?? 0), 0);
      const totalTokens = activeSelectedRun.totalTokens ?? steps.reduce((s, x) => s + (x.tokensUsed ?? 0), 0);
      const toolCalls = steps.reduce((s, x) => s + (x.toolCalls ?? 0), 0);
      const llmTurns = steps.reduce((s, x) => s + (x.turns ?? (x.model ? 1 : 0)), 0);
      const maxMcpTools = Math.max(0, ...steps.map((x) => x.mcpToolCount ?? 0));

      const modelBuckets = new Map<
        string,
        {
          model: string;
          calls: number;
          inputTokens: number;
          outputTokens: number;
          cachedTokens: number;
          reasoningTokens: number;
          tokens: number;
          tokenSharePct: number;
        }
      >();
      for (const s of steps) {
        if ((s.tokensUsed ?? 0) === 0 && !s.model) continue;
        const mName = s.model || 'Unknown Model';
        const cur = modelBuckets.get(mName) ?? {
          model: mName,
          calls: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          reasoningTokens: 0,
          tokens: 0,
          tokenSharePct: 0,
        };
        cur.calls += s.turns ?? 1;
        cur.inputTokens += s.inputTokens ?? 0;
        cur.outputTokens += s.outputTokens ?? 0;
        cur.cachedTokens += s.cachedTokens ?? 0;
        cur.reasoningTokens += s.reasoningTokens ?? 0;
        cur.tokens += s.tokensUsed ?? 0;
        modelBuckets.set(mName, cur);
      }
      const models = Array.from(modelBuckets.values())
        .map((m) => ({
          ...m,
          tokenSharePct: totalTokens > 0 ? Math.round((m.tokens / totalTokens) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.tokens - a.tokens);

      return {
        mode: 'single' as const,
        run: activeSelectedRun,
        inputTokens,
        outputTokens,
        cachedTokens,
        reasoningTokens,
        totalTokens,
        toolCalls,
        llmTurns,
        maxMcpTools,
        latencyMs: activeSelectedRun.totalLatencyMs,
        models,
        steps,
      };
    }

    return {
      mode: 'all' as const,
      run: null,
      inputTokens: data.totalInputTokens,
      outputTokens: data.totalOutputTokens,
      cachedTokens: data.totalCachedTokens,
      reasoningTokens: data.totalReasoningTokens,
      totalTokens: data.totalTokens,
      toolCalls: data.totalToolCalls,
      llmTurns: data.costByModel.reduce((s, m) => s + m.calls, 0),
      maxMcpTools: Math.max(
        0,
        ...data.recentRuns.flatMap((r) => r.steps.map((st) => st.mcpToolCount ?? 0))
      ),
      latencyMs: data.avgLatencyMs,
      models: data.costByModel,
      steps: [],
    };
  }, [data, activeSelectedRun]);

  if (loading && !data) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[var(--kn-bg)] text-[var(--kn-text-muted)] text-[13px]">
        Loading workflow token analytics...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 bg-[var(--kn-bg)] p-6">
        <p className="text-[13px] text-[var(--kn-error)]">{error}</p>
        <button
          type="button"
          onClick={() => void loadAnalytics()}
          className="px-3 py-1.5 rounded-lg gloss-card text-[12px] text-[var(--kn-text)]"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data || !scoped) return null;

  const avgTokensPerRun = data.totalRuns > 0 ? Math.round(data.totalTokens / data.totalRuns) : 0;
  const cacheHitPct =
    scoped.inputTokens > 0 ? Math.round((scoped.cachedTokens / scoped.inputTokens) * 1000) / 10 : 0;
  const uncachedInput = Math.max(0, scoped.inputTokens - scoped.cachedTokens);
  const splitDenom = Math.max(
    1,
    uncachedInput + scoped.cachedTokens + scoped.outputTokens + scoped.reasoningTokens
  );

  const maxRunTokens = Math.max(1, ...runsChronological.map((r) => r.totalTokens ?? 0));
  const hoveredRun = hoverRunId ? runsChronological.find((r) => r.id === hoverRunId) ?? null : null;

  return (
    <div className="flex-1 overflow-y-auto bg-[var(--kn-bg)]">
      <div className="max-w-6xl mx-auto px-6 py-7 flex flex-col gap-6 animate-page">
        {/* Top Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-[22px] leading-[28px] tracking-[-0.025em] font-semibold text-[var(--kn-text)]">
                {data.flowName}
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono border border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)]">
                {data.totalRuns} recorded run{data.totalRuns === 1 ? '' : 's'}
              </span>
            </div>
            <p className="text-[12px] text-[var(--kn-text-muted)]">
              Per-run & per-agent token consumption breakdown (Input, Output, Cached, Reasoning & Total Tokens).
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={onOpenEditor}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg gloss-card text-[12px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] transition-colors"
            >
              <ArrowLeft size={13} />
              <span>Canvas</span>
            </button>
            <button
              type="button"
              onClick={() => void loadAnalytics()}
              title="Refresh analytics"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg gloss-card text-[12px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] transition-colors"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={onRunOneShot}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg gloss-cta text-[12px] font-medium active:scale-95 transition-all"
              >
                <Play size={12} fill="currentColor" />
                <span>Run Flow</span>
              </button>
            )}
          </div>
        </div>

        {/* Run Selector Bar — distinguish individual runs at a glance */}
        {data.recentRuns.length > 0 && (
          <section className="rounded-2xl gloss-card p-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-[12px] font-medium text-[var(--kn-text)]">
                <Layers size={13} className="text-[#818CF8]" />
                <span>Inspect Run</span>
                <span className="text-[11px] font-normal text-[var(--kn-text-muted)]">
                  — pick any single run below to isolate its exact agent token usage, or view All Runs combined
                </span>
              </div>
              {activeSelectedRun && (
                <span className="font-mono text-[11px] text-[#818CF8]">
                  Viewing {activeSelectedRun.id} ({formatNum(activeSelectedRun.totalTokens)} tok)
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedRunId('all')}
                className={`shrink-0 px-3 py-2 rounded-xl border text-left transition-all ${
                  selectedRunId === 'all'
                    ? 'border-[#818CF8] bg-[#818CF8]/15 text-[var(--kn-text)]'
                    : 'border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                }`}
              >
                <div className="text-[11px] font-semibold">All Runs ({data.totalRuns})</div>
                <div className="font-mono text-[10px] opacity-80">{formatNum(data.totalTokens)} tok total</div>
              </button>

              {data.recentRuns.map((run, idx) => {
                const isSelected = activeSelectedRun?.id === run.id;
                const dotColor =
                  run.status === 'completed'
                    ? 'bg-[var(--kn-success)]'
                    : run.status === 'error'
                      ? 'bg-[var(--kn-error)]'
                      : 'bg-[var(--kn-warning)]';
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => setSelectedRunId(run.id)}
                    className={`shrink-0 px-3 py-2 rounded-xl border text-left transition-all ${
                      isSelected
                        ? 'border-[#818CF8] bg-[#818CF8]/15 text-[var(--kn-text)] shadow-sm'
                        : 'border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-medium">
                      <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                      <span>Run #{data.recentRuns.length - idx}</span>
                      <span className="font-mono text-[10px] opacity-70">{run.triggerSource}</span>
                    </div>
                    <div className="font-mono text-[10px] mt-0.5 flex items-center gap-2">
                      <span className="font-semibold text-[var(--kn-text)]">{formatNum(run.totalTokens)} tok</span>
                      <span className="opacity-70">{formatMs(run.totalLatencyMs)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Scoped KPIs (4 Clean Token-Focused Cards) */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-2xl gloss-card p-4 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--kn-text-muted)]">
              <span>{scoped.run ? 'Selected Run' : 'Total Runs'}</span>
              <Activity size={13} />
            </div>
            <div className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--kn-text)] truncate">
              {scoped.run ? scoped.run.id : `${formatNum(data.totalRuns)} runs`}
            </div>
            <div className="text-[11px] font-mono text-[var(--kn-text-muted)]">
              {scoped.run
                ? `${scoped.run.triggerSource} · ${new Date(scoped.run.startedAt).toLocaleTimeString()}`
                : `${data.runs24h} in 24h · ${data.completedRuns} ok / ${data.errorRuns} err`}
            </div>
          </div>

          <div className="rounded-2xl gloss-card p-4 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--kn-text-muted)]">
              <span>{scoped.run ? 'Run Total Tokens' : 'Total Flow Tokens'}</span>
              <Sparkles size={13} className="text-[var(--kn-accent-soft)]" />
            </div>
            <div className="text-[24px] font-semibold font-mono tracking-[-0.02em] text-[var(--kn-text)] tabular-nums">
              {formatNum(scoped.totalTokens)}
            </div>
            <div className="text-[11px] font-mono text-[var(--kn-text-muted)]">
              {scoped.run
                ? `In ${formatNum(scoped.inputTokens)} · Out ${formatNum(scoped.outputTokens)}`
                : `Avg ${formatNum(avgTokensPerRun)} tok / run`}
            </div>
          </div>

          <div className="rounded-2xl gloss-card p-4 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--kn-text-muted)]">
              <span>Agent Loop & Tools</span>
              <Wrench size={13} />
            </div>
            <div className="text-[24px] font-semibold font-mono tracking-[-0.02em] text-[var(--kn-text)] tabular-nums">
              {scoped.toolCalls} tool{scoped.toolCalls === 1 ? '' : 's'}
            </div>
            <div className="text-[11px] font-mono text-[var(--kn-text-muted)]">
              {scoped.llmTurns > 0 ? `${scoped.llmTurns} LLM turn(s)` : 'No agent turns'}
              {scoped.maxMcpTools > 0 ? ` · ${scoped.maxMcpTools} MCP schemas` : ''}
            </div>
          </div>

          <div className="rounded-2xl gloss-card p-4 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--kn-text-muted)]">
              <span>{scoped.run ? 'Run Duration & Status' : 'Success & Latency'}</span>
              <Clock size={13} />
            </div>
            <div className="text-[24px] font-semibold font-mono tracking-[-0.02em] text-[var(--kn-text)] tabular-nums">
              {formatMs(scoped.latencyMs)}
            </div>
            <div className="text-[11px] font-mono text-[var(--kn-text-muted)] flex items-center gap-2">
              {scoped.run ? (
                <span className="uppercase">{scoped.run.status}</span>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 size={11} className="text-[var(--kn-success)]" />
                    {data.totalRuns > 0 ? `${data.successRatePct}%` : '—'}
                  </span>
                  <span>·</span>
                  <span>p95 {formatMs(data.p95LatencyMs)}</span>
                </>
              )}
            </div>
          </div>
        </section>

        {/* Token Composition Ledger for Selected Run (or All Runs) */}
        <section className="rounded-2xl gloss-card p-5 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">
                Token Composition {scoped.run ? `· ${scoped.run.id}` : '· All Runs'}
              </h2>
              <p className="text-[11px] text-[var(--kn-text-muted)]">
                Input, Output, Cached prompt tokens, and Reasoning tokens consumed across agents in this{' '}
                {scoped.run ? 'run' : 'workflow'}.
              </p>
            </div>
            <div className="font-mono text-[12px] text-[var(--kn-text)] tabular-nums">
              Final Total: <span className="font-semibold">{formatNum(scoped.totalTokens)}</span> tokens
            </div>
          </div>

          {/* Segmented token ratio bar */}
          <div className="h-2.5 rounded-full bg-[var(--kn-surface-lowest)] overflow-hidden flex border border-[var(--kn-outline-variant)]">
            {scoped.totalTokens > 0 && (
              <>
                <div
                  title={`Uncached Input: ${formatNum(uncachedInput)}`}
                  className="bg-[#60A5FA] h-full transition-all"
                  style={{ width: `${(uncachedInput / splitDenom) * 100}%` }}
                />
                <div
                  title={`Cached Prompt Tokens: ${formatNum(scoped.cachedTokens)}`}
                  className="bg-[#2DD4BF] h-full transition-all"
                  style={{ width: `${(scoped.cachedTokens / splitDenom) * 100}%` }}
                />
                <div
                  title={`Output Tokens: ${formatNum(scoped.outputTokens)}`}
                  className="bg-[#34D399] h-full transition-all"
                  style={{ width: `${(scoped.outputTokens / splitDenom) * 100}%` }}
                />
                <div
                  title={`Reasoning / Thought Tokens: ${formatNum(scoped.reasoningTokens)}`}
                  className="bg-[#A78BFA] h-full transition-all"
                  style={{ width: `${(scoped.reasoningTokens / splitDenom) * 100}%` }}
                />
              </>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--kn-text-muted)]">
                <span className="w-2 h-2 rounded-full bg-[#60A5FA]" />
                <span>Input Tokens</span>
              </div>
              <div className="text-[17px] font-semibold font-mono text-[var(--kn-text)] mt-1 tabular-nums">
                {formatNum(scoped.inputTokens)}
              </div>
              <div className="text-[10px] font-mono text-[var(--kn-text-muted)]">
                {scoped.totalTokens > 0
                  ? `${Math.round((scoped.inputTokens / scoped.totalTokens) * 1000) / 10}%`
                  : '0%'}{' '}
                of total
              </div>
            </div>

            <div className="rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--kn-text-muted)]">
                <span className="w-2 h-2 rounded-full bg-[#34D399]" />
                <span>Output Tokens</span>
              </div>
              <div className="text-[17px] font-semibold font-mono text-[var(--kn-text)] mt-1 tabular-nums">
                {formatNum(scoped.outputTokens)}
              </div>
              <div className="text-[10px] font-mono text-[var(--kn-text-muted)]">
                {scoped.totalTokens > 0
                  ? `${Math.round((scoped.outputTokens / scoped.totalTokens) * 1000) / 10}%`
                  : '0%'}{' '}
                of total
              </div>
            </div>

            <div className="rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--kn-text-muted)]">
                <span className="w-2 h-2 rounded-full bg-[#2DD4BF]" />
                <span>Cached Tokens</span>
              </div>
              <div className="text-[17px] font-semibold font-mono text-[var(--kn-text)] mt-1 tabular-nums">
                {formatNum(scoped.cachedTokens)}
              </div>
              <div className="text-[10px] font-mono text-[var(--kn-text-muted)]">{cacheHitPct}% of prompt</div>
            </div>

            <div className="rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--kn-text-muted)]">
                <span className="w-2 h-2 rounded-full bg-[#A78BFA]" />
                <span>Reasoning Tokens</span>
              </div>
              <div className="text-[17px] font-semibold font-mono text-[var(--kn-text)] mt-1 tabular-nums">
                {formatNum(scoped.reasoningTokens)}
              </div>
              <div className="text-[10px] font-mono text-[var(--kn-text-muted)]">Thoughts / CoT</div>
            </div>

            <div className="rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-strong)] px-3.5 py-2.5 col-span-2 sm:col-span-1">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--kn-text-muted)]">
                <Sparkles size={11} className="text-[var(--kn-accent-soft)]" />
                <span>Final Total</span>
              </div>
              <div className="text-[17px] font-semibold font-mono text-[var(--kn-text)] mt-1 tabular-nums">
                {formatNum(scoped.totalTokens)}
              </div>
              <div className="text-[10px] font-mono text-[var(--kn-text-muted)]">
                {scoped.run ? 'This run total' : `${formatNum(avgTokensPerRun)} avg / run`}
              </div>
            </div>
          </div>
        </section>

        {/* Per-Agent Token Breakdown (Strictly for the Selected Run or Aggregate) */}
        <section className="rounded-2xl gloss-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--kn-outline-variant)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot size={14} className="text-[#818CF8]" />
              <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">
                Agent & Block Consumption {scoped.run ? `· ${scoped.run.id}` : '· All Runs Combined'}
              </h2>
            </div>
            {scoped.maxMcpTools > 0 && (
              <span className="font-mono text-[10px] text-[var(--kn-text-muted)]">
                Tip: {scoped.maxMcpTools} MCP tool schemas are resent on every LLM turn inside a tool-calling loop
              </span>
            )}
          </div>

          {scoped.run && scoped.run.error && (
            <div className="mx-5 mt-3 flex items-start gap-2 px-3 py-2 rounded-lg bg-[var(--kn-error-container)] border border-red-500/30 text-[11px] font-mono text-[var(--kn-error)]">
              <AlertTriangle size={13} className="shrink-0 mt-0.5" />
              <span>{scoped.run.error}</span>
            </div>
          )}

          {scoped.mode === 'single' ? (
            scoped.steps.length === 0 ? (
              <div className="px-5 py-8 text-center text-[12px] text-[var(--kn-text-muted)]">
                No steps recorded in this run.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[var(--kn-outline-variant)] text-[10px] font-mono uppercase text-[var(--kn-text-muted)]">
                      <th className="py-2.5 px-4">Agent / Block</th>
                      <th className="py-2.5 px-3">Model</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Latency</th>
                      <th className="py-2.5 px-3 text-right">Turns & Tools</th>
                      <th className="py-2.5 px-3 text-right">Input</th>
                      <th className="py-2.5 px-3 text-right">Output</th>
                      <th className="py-2.5 px-3 text-right">Cached</th>
                      <th className="py-2.5 px-3 text-right">Reasoning</th>
                      <th className="py-2.5 px-3 text-right">Final Total</th>
                      <th className="py-2.5 px-4 text-right">Run Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--kn-outline-variant)]">
                    {scoped.steps.map((s) => {
                      const sharePct =
                        scoped.totalTokens > 0
                          ? Math.round(((s.tokensUsed ?? 0) / scoped.totalTokens) * 1000) / 10
                          : 0;
                      return (
                        <tr key={`${scoped.run!.id}_${s.nodeId}`} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-[var(--kn-text)]">{s.nodeLabel}</div>
                            <div className="font-mono text-[10px] uppercase text-[var(--kn-text-muted)]">{s.kind}</div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--kn-text-muted)]">
                            {s.model || '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <StepStatusPill status={s.status} />
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatMs(s.latencyMs)}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[11px]">
                            {s.kind === 'agent' ? (
                              <div className="flex flex-col items-end gap-1">
                                <span>
                                  {s.turns ?? 1}t · {s.toolCalls ?? 0} tool{(s.toolCalls ?? 0) === 1 ? '' : 's'}
                                  {s.mcpToolCount ? (
                                    <span className="text-[var(--kn-text-muted)]"> ({s.mcpToolCount} schemas)</span>
                                  ) : null}
                                </span>
                                {s.toolNames && s.toolNames.length > 0 && (
                                  <div className="flex flex-wrap justify-end gap-1">
                                    {s.toolNames.map((tn) => (
                                      <span
                                        key={tn}
                                        className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[var(--kn-success)] text-[10px]"
                                      >
                                        {tn}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[var(--kn-text-muted)]">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#60A5FA]">
                            {formatNum(s.inputTokens)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#34D399]">
                            {formatNum(s.outputTokens)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#2DD4BF]">
                            {formatNum(s.cachedTokens)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#A78BFA]">
                            {formatNum(s.reasoningTokens)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                            {formatNum(s.tokensUsed)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-[11px] text-[var(--kn-text-muted)] tabular-nums">
                            {sharePct}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : data.nodePerformance.length === 0 ? (
            <div className="px-5 py-8 text-center text-[12px] text-[var(--kn-text-muted)]">
              No executed block metrics yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-[var(--kn-outline-variant)] text-[10px] font-mono uppercase text-[var(--kn-text-muted)]">
                    <th className="py-2.5 px-4">Agent / Block</th>
                    <th className="py-2.5 px-3 text-right">Runs</th>
                    <th className="py-2.5 px-3 text-right">Errors</th>
                    <th className="py-2.5 px-3 text-right">Avg Latency</th>
                    <th className="py-2.5 px-3 text-right">Tools</th>
                    <th className="py-2.5 px-3 text-right">Input</th>
                    <th className="py-2.5 px-3 text-right">Output</th>
                    <th className="py-2.5 px-3 text-right">Cached</th>
                    <th className="py-2.5 px-3 text-right">Reasoning</th>
                    <th className="py-2.5 px-4 text-right">Final Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--kn-outline-variant)]">
                  {data.nodePerformance.map((n) => (
                    <tr key={n.nodeId} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-[var(--kn-text)]">{n.nodeLabel}</div>
                        <div className="font-mono text-[10px] uppercase text-[var(--kn-text-muted)]">{n.kind}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatNum(n.runs)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {n.errors > 0 ? (
                          <span className="text-[var(--kn-error)]">{n.errors}</span>
                        ) : (
                          <span className="text-[var(--kn-text-muted)]">0</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatMs(n.avgLatencyMs)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{n.toolCalls}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#60A5FA]">
                        {formatNum(n.inputTokens)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#34D399]">
                        {formatNum(n.outputTokens)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#2DD4BF]">
                        {formatNum(n.cachedTokens)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#A78BFA]">
                        {formatNum(n.reasoningTokens)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                        {formatNum(n.totalTokens)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Row: Run-to-Run Token Comparison Chart + Trigger Channels */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 rounded-2xl gloss-card p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">Run-to-Run Token Variance</h2>
                <p className="text-[11px] text-[var(--kn-text-muted)]">
                  {hoveredRun
                    ? `${hoveredRun.id} (${hoveredRun.triggerSource}): ${formatNum(hoveredRun.totalTokens)} tok — In ${formatNum(hoveredRun.totalInputTokens)} · Out ${formatNum(hoveredRun.totalOutputTokens)}`
                    : 'Click any bar to inspect that specific run and compare why token counts vary.'}
                </p>
              </div>
              <div className="flex items-center gap-3 text-[10px] font-mono text-[var(--kn-text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-sm bg-[#60A5FA]" /> Input
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-sm bg-[#34D399]" /> Output
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-sm bg-[#A78BFA]" /> Reasoning
                </span>
              </div>
            </div>

            {runsChronological.length === 0 ? (
              <div className="h-36 flex items-center justify-center text-[12px] text-[var(--kn-text-muted)]">
                Run this workflow to compare token usage across runs.
              </div>
            ) : (
              <div className="h-36 flex items-end gap-2 pt-2">
                {runsChronological.map((r, idx) => {
                  const tok = r.totalTokens ?? 0;
                  const rIn = r.totalInputTokens ?? 0;
                  const rOut = r.totalOutputTokens ?? 0;
                  const rReason = r.totalReasoningTokens ?? 0;
                  const totalParts = Math.max(1, rIn + rOut + rReason);
                  const heightPct = tok > 0 ? Math.max(12, Math.round((tok / maxRunTokens) * 100)) : 6;
                  const isActive = activeSelectedRun?.id === r.id;

                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRunId(r.id)}
                      onMouseEnter={() => setHoverRunId(r.id)}
                      onMouseLeave={() => setHoverRunId(null)}
                      className="flex-1 h-full flex flex-col items-center justify-end gap-1.5 group"
                    >
                      <div
                        className={`w-full max-w-[30px] rounded-md overflow-hidden flex flex-col justify-end transition-all ${
                          isActive
                            ? 'ring-2 ring-[#818CF8] ring-offset-1 ring-offset-transparent'
                            : 'opacity-80 group-hover:opacity-100'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      >
                        {rReason > 0 && (
                          <div className="w-full bg-[#A78BFA]" style={{ height: `${(rReason / totalParts) * 100}%` }} />
                        )}
                        {rOut > 0 && (
                          <div className="w-full bg-[#34D399]" style={{ height: `${(rOut / totalParts) * 100}%` }} />
                        )}
                        <div
                          className="w-full bg-[#60A5FA]"
                          style={{ height: `${tok > 0 ? (rIn / totalParts) * 100 : 100}%` }}
                        />
                      </div>
                      <span
                        className={`font-mono text-[9px] ${
                          isActive ? 'text-[#818CF8] font-semibold' : 'text-[var(--kn-text-muted)]'
                        }`}
                      >
                        #{idx + 1}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-2xl gloss-card p-5 flex flex-col gap-3">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">Trigger Channels</h2>
              <p className="text-[11px] text-[var(--kn-text-muted)]">Entry sources initiating this flow.</p>
            </div>
            {data.triggerBreakdown.length === 0 ? (
              <div className="flex-1 flex items-center justify-center text-[12px] text-[var(--kn-text-muted)]">
                No runs recorded yet.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 mt-1">
                {data.triggerBreakdown.map((trig) => (
                  <div key={trig.source} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="text-[var(--kn-text)] font-medium">{trig.source}</span>
                      <span className="font-mono text-[11px] text-[var(--kn-text-muted)]">
                        {trig.count} ({trig.sharePct}%)
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--kn-surface-lowest)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#818CF8]"
                        style={{ width: `${Math.max(4, trig.sharePct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Usage by Model (Token-Only) */}
        <section className="rounded-2xl gloss-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--kn-outline-variant)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu size={14} className="text-[var(--kn-accent-soft)]" />
              <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">
                Usage by Model {scoped.run ? `· ${scoped.run.id}` : '· All Runs'}
              </h2>
            </div>
            <span className="font-mono text-[11px] text-[var(--kn-text-muted)]">
              {scoped.models.length} model{scoped.models.length === 1 ? '' : 's'}
            </span>
          </div>

          {scoped.models.length === 0 ? (
            <div className="px-5 py-8 text-center text-[12px] text-[var(--kn-text-muted)]">
              No model token usage recorded in this scope.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-[var(--kn-outline-variant)] text-[10px] font-mono uppercase text-[var(--kn-text-muted)]">
                    <th className="py-2.5 px-4">Model</th>
                    <th className="py-2.5 px-3 text-right">{scoped.run ? 'LLM Turns' : 'Calls'}</th>
                    <th className="py-2.5 px-3 text-right">Input</th>
                    <th className="py-2.5 px-3 text-right">Output</th>
                    <th className="py-2.5 px-3 text-right">Cached</th>
                    <th className="py-2.5 px-3 text-right">Reasoning</th>
                    <th className="py-2.5 px-3 text-right">Final Total</th>
                    <th className="py-2.5 px-4 text-right">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--kn-outline-variant)]">
                  {scoped.models.map((m) => (
                    <tr key={m.model} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-[var(--kn-text)]">{m.model}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatNum(m.calls)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#60A5FA]">
                        {formatNum(m.inputTokens)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#34D399]">
                        {formatNum(m.outputTokens)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#2DD4BF]">
                        {formatNum(m.cachedTokens)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#A78BFA]">
                        {formatNum(m.reasoningTokens)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                        {formatNum(m.tokens)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-[11px] text-[var(--kn-text-muted)] tabular-nums">
                        {m.tokenSharePct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* All Individual Runs Comparison Table (Click any row to inspect above) */}
        <section className="rounded-2xl gloss-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--kn-outline-variant)] flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Database size={14} className="text-[var(--kn-success)]" />
              <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">All Runs Comparison Ledger</h2>
            </div>
            <div className="flex items-center gap-3">
              {data.recentRuns.some((r) => r.status === 'running' || r.status === 'paused') && (
                <button
                  type="button"
                  onClick={async () => {
                    await api.stopFlowRuns(flowId);
                    await loadAnalytics();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--kn-error-container)] text-[var(--kn-on-error-container)] font-mono text-[10px] font-semibold hover:opacity-90"
                >
                  <Square size={10} fill="currentColor" />
                  <span>
                    Stop All Running (
                    {data.recentRuns.filter((r) => r.status === 'running' || r.status === 'paused').length})
                  </span>
                </button>
              )}
              <span className="font-mono text-[11px] text-[var(--kn-text-muted)]">
                Click any run to inspect its per-agent tokens
              </span>
            </div>
          </div>

          {data.recentRuns.length === 0 ? (
            <div className="px-5 py-10 text-center text-[12px] text-[var(--kn-text-muted)]">
              No execution history for this workflow yet. Click Run Flow to capture your first run.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-[var(--kn-outline-variant)] text-[10px] font-mono uppercase text-[var(--kn-text-muted)]">
                    <th className="py-2.5 px-4">Run</th>
                    <th className="py-2.5 px-3">Trigger</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Latency</th>
                    <th className="py-2.5 px-3 text-right">Tools</th>
                    <th className="py-2.5 px-3 text-right">Input</th>
                    <th className="py-2.5 px-3 text-right">Output</th>
                    <th className="py-2.5 px-3 text-right">Cached</th>
                    <th className="py-2.5 px-3 text-right">Reasoning</th>
                    <th className="py-2.5 px-4 text-right">Final Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--kn-outline-variant)]">
                  {data.recentRuns.map((run, idx) => {
                    const isSelected = activeSelectedRun?.id === run.id;
                    const runTools = run.steps.reduce((s, x) => s + (x.toolCalls ?? 0), 0);
                    const runToolNames = Array.from(new Set(run.steps.flatMap((s) => s.toolNames ?? [])));
                    const statusColor =
                      run.status === 'completed'
                        ? 'text-[var(--kn-success)]'
                        : run.status === 'error'
                          ? 'text-[var(--kn-error)]'
                          : 'text-[var(--kn-warning)]';

                    return (
                      <tr
                        key={run.id}
                        onClick={() => setSelectedRunId(run.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#818CF8]/10' : 'hover:bg-white/[0.025]'
                        }`}
                      >
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold text-[var(--kn-text)]">
                              #{data.recentRuns.length - idx} · {run.id}
                            </span>
                            {isSelected && (
                              <span className="px-1.5 py-0.5 rounded bg-[#818CF8]/20 text-[#818CF8] font-mono text-[9px] uppercase">
                                Inspecting
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-[var(--kn-text-muted)]">
                            {new Date(run.startedAt).toLocaleString()}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--kn-text-muted)]">
                          {run.triggerSource}
                        </td>
                        <td className={`py-2.5 px-3 font-mono text-[11px] uppercase font-semibold ${statusColor}`}>
                          <div className="flex items-center gap-2">
                            <span>{run.status}</span>
                            {(run.status === 'running' || run.status === 'paused') && (
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  await api.stopRun(run.id);
                                  await loadAnalytics();
                                }}
                                title="Stop this run"
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--kn-error-container)] text-[var(--kn-on-error-container)] text-[9px] font-semibold hover:opacity-90"
                              >
                                <Square size={8} fill="currentColor" />
                                <span>Stop</span>
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatMs(run.totalLatencyMs)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <div>{runTools}</div>
                          {runToolNames.length > 0 && (
                            <div className="text-[10px] text-[var(--kn-text-muted)] truncate max-w-[140px] ml-auto">
                              {runToolNames.join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#60A5FA]">
                          {formatNum(run.totalInputTokens)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#34D399]">
                          {formatNum(run.totalOutputTokens)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#2DD4BF]">
                          {formatNum(run.totalCachedTokens)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#A78BFA]">
                          {formatNum(run.totalReasoningTokens)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-[var(--kn-text)]">
                          {formatNum(run.totalTokens)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
