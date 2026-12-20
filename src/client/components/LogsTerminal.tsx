import { CheckCircle2, Download, FileText, Loader2, Terminal, Trash2, X, XCircle } from 'lucide-react';
import { ExecutionRun } from '../../shared/types';
import { api } from '../api';

interface LogsTerminalProps {
  activeRun: ExecutionRun | null;
  drawerOpen: boolean;
  inspectorOpen: boolean;
  onClose: () => void;
  onClear: () => void;
}

/**
 * Bottom terminal drawer displaying clean step-by-step execution logs (Step 1, Step 2, ...)
 * with live spinning status indicators.
 */
export function LogsTerminal({
  activeRun,
  drawerOpen,
  inspectorOpen,
  onClose,
  onClear,
}: LogsTerminalProps) {
  const leftClass = drawerOpen ? 'left-[344px]' : 'left-[84px]';
  const rightClass = inspectorOpen ? 'right-[336px]' : 'right-4';

  const isRunning = activeRun?.status === 'running' || activeRun?.status === 'paused';

  return (
    <section
      aria-label="Execution logs terminal"
      className={`fixed bottom-4 ${leftClass} ${rightClass} h-[228px] z-20 rounded-2xl panel-surface flex flex-col overflow-hidden transition-all duration-200 animate-drawer-bottom`}
    >
      {/* Terminal Header */}
      <div className="h-9 px-3.5 border-b border-[var(--kn-outline-variant)] flex items-center justify-between gap-3 shrink-0 bg-[var(--kn-surface-lowest)]">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal size={13} className="text-[var(--kn-accent-soft)] shrink-0" />
          <span className="text-[12px] font-medium text-[var(--kn-text)]">Logs</span>
          {activeRun && (
            <>
              <span className="text-[var(--kn-outline-strong)]">·</span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--kn-text-muted)] truncate">
                {isRunning && <Loader2 size={11} className="animate-spin text-emerald-400" />}
                <span>
                  {activeRun.mode} · {activeRun.status}
                </span>
                <span className="tabular-nums">({activeRun.totalLatencyMs} ms)</span>
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {activeRun && (
            <button
              type="button"
              onClick={onClear}
              title="Clear logs"
              className="w-6 h-6 rounded-md text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06] flex items-center justify-center"
            >
              <Trash2 size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Minimize logs"
            className="w-6 h-6 rounded-md text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06] flex items-center justify-center"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Terminal Body */}
      <div className="flex-1 p-3 overflow-y-auto font-mono text-[11px] leading-relaxed flex flex-col gap-1.5">
        {!activeRun ? (
          <p className="text-[var(--kn-text-muted)]">
            $ ready — run the workflow to stream step-by-step execution logs here.
          </p>
        ) : (
          <>
            <div className="text-[var(--kn-text-muted)]">
              [{new Date(activeRun.startedAt).toLocaleTimeString()}] ▶ {activeRun.flowName} · trigger=
              {activeRun.triggerSource} · mode={activeRun.mode}
            </div>

            {activeRun.steps.map((step, idx) => (
              <div
                key={step.nodeId}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {step.status === 'running' ? (
                      <Loader2 size={12} className="animate-spin text-emerald-400 shrink-0" />
                    ) : step.status === 'completed' ? (
                      <CheckCircle2 size={12} className="text-emerald-400 shrink-0" />
                    ) : step.status === 'error' ? (
                      <XCircle size={12} className="text-rose-400 shrink-0" />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-[var(--kn-text-muted)]/40 shrink-0" />
                    )}
                    <span className="text-[var(--kn-text)] font-medium truncate">
                      Step {idx + 1}/{activeRun.steps.length} · {step.nodeLabel}
                    </span>
                  </div>
                  <span
                    className={`tabular-nums shrink-0 ${
                      step.status === 'error'
                        ? 'text-[var(--kn-error)]'
                        : step.status === 'completed'
                          ? 'text-[var(--kn-success)]'
                          : 'text-[var(--kn-text-muted)]'
                    }`}
                  >
                    {step.status === 'completed' || step.status === 'error'
                      ? `${step.latencyMs}ms${step.tokensUsed > 0 ? ` · ${step.tokensUsed} tok` : ''}`
                      : step.status}
                  </span>
                </div>

                {step.inputPreview && (
                  <div className="text-[10px] text-[var(--kn-text-muted)] truncate pl-5">
                    in: {step.inputPreview}
                  </div>
                )}
                {step.outputPreview && (
                  <div className="text-[10px] text-[var(--kn-text)]/90 whitespace-pre-wrap break-words pl-5">
                    out: {step.outputPreview}
                  </div>
                )}
                {step.error && (
                  <div className="text-[10px] text-[var(--kn-error)] break-words pl-5">err: {step.error}</div>
                )}
              </div>
            ))}

            {activeRun.finalOutput && (
              <div className="mt-1 px-2.5 py-2 rounded-lg border border-emerald-400/35 bg-emerald-400/5 text-[11px] text-[var(--kn-text)]">
                <span className="text-[var(--kn-success)] font-semibold">OUTPUT ▸ </span>
                <span className="whitespace-pre-wrap break-words">{activeRun.finalOutput}</span>
              </div>
            )}

            {(activeRun.outputAssets ?? []).length > 0 && (
              <div className="mt-1 flex flex-col gap-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--kn-text-muted)]">
                  Output Assets ({activeRun.outputAssets!.length})
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeRun.outputAssets!.map((asset) => (
                    <div
                      key={asset.id}
                      className="flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <FileText size={12} className="text-emerald-400 shrink-0" />
                        <span className="text-[11px] font-medium text-[var(--kn-text)] truncate max-w-[200px]">
                          {asset.name}
                        </span>
                        <span className="text-[10px] font-mono text-[var(--kn-text-muted)] shrink-0">
                          {Math.max(1, Math.round(asset.sizeBytes / 1024))} KB
                        </span>
                      </div>
                      <a
                        href={api.getAssetDownloadUrl(asset.id)}
                        download={asset.name}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--kn-surface-container)] hover:border-[var(--kn-accent-soft)] border border-[var(--kn-outline-variant)] text-[10px] font-medium text-[var(--kn-text)]"
                      >
                        <Download size={11} />
                        <span>Download</span>
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeRun.error && (
              <div className="mt-1 px-2.5 py-2 rounded-lg border border-rose-400/35 bg-rose-400/10 text-[11px] text-[var(--kn-error)]">
                ERROR ▸ {activeRun.error}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
