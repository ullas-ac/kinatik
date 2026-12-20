import {
  ArrowUpRight,
  BarChart3,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  Workflow,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { FlowListItem, WorkspaceUser } from '../../shared/types';
import { AppHeader, AppPage } from './AppHeader';
import { ConfirmDeleteFlowModal } from './Modals';

interface FlowsOverviewProps {
  flows: FlowListItem[];
  activeUser: WorkspaceUser | null;
  theme: 'dark' | 'light';
  hasCurrentFlow: boolean;
  onToggleTheme: () => void;
  onSignOut?: () => void;
  onNavigate: (page: AppPage) => void;
  onOpenFlow: (id: string, initialTab?: 'editor' | 'analytics') => Promise<void>;
  onCreateFlow: () => void;
  onOpenImport: () => void;
  onDeleteFlow: (id: string) => Promise<void>;
}

/**
 * Primary landing view listing draft and published workflows cleanly without noisy telemetry cards.
 */
export function FlowsOverview({
  flows,
  activeUser,
  theme,
  hasCurrentFlow,
  onToggleTheme,
  onSignOut,
  onNavigate,
  onOpenFlow,
  onCreateFlow,
  onOpenImport,
  onDeleteFlow,
}: FlowsOverviewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [search, setSearch] = useState('');
  const [openingFlowId, setOpeningFlowId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FlowListItem | null>(null);

  const handleOpen = async (id: string, tab: 'editor' | 'analytics' = 'editor') => {
    if (openingFlowId) return;
    setOpeningFlowId(id);
    try {
      await onOpenFlow(id, tab);
    } finally {
      setOpeningFlowId(null);
    }
  };

  const isReadonly = activeUser?.role === 'readonly';

  const counts = useMemo(() => {
    const pub = flows.filter((f) => f.status === 'published').length;
    const draft = flows.filter((f) => f.status === 'draft').length;
    return { all: flows.length, published: pub, draft };
  }, [flows]);

  const filtered = useMemo(() => {
    const searchQuery = search.trim().toLowerCase();
    return flows.filter((f) => {
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      if (!searchQuery) return true;
      return `${f.name} ${f.description} ${f.triggerLabel} ${f.mcpSummary}`.toLowerCase().includes(searchQuery);
    });
  }, [flows, statusFilter, search]);

  const portLabel = typeof window !== 'undefined' && window.location.port ? `:${window.location.port}` : ':4180';

  return (
    <div className="min-h-screen flex flex-col overview-bg">
      <AppHeader
        activePage="overview"
        hasCurrentFlow={hasCurrentFlow}
        activeUser={activeUser}
        theme={theme}
        onNavigate={onNavigate}
        onToggleTheme={onToggleTheme}
        onSignOut={onSignOut}
        rightActions={
          <>
            <button
              type="button"
              disabled={isReadonly}
              onClick={onOpenImport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[var(--kn-text-muted)] text-[12px] font-medium hover:bg-white/[0.06] hover:text-[var(--kn-text)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Upload size={14} strokeWidth={1.75} />
              <span>Import</span>
            </button>

            <button
              type="button"
              disabled={isReadonly}
              onClick={onCreateFlow}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg gloss-cta text-[12px] font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95"
            >
              <Plus size={14} strokeWidth={2} />
              <span>New Flow</span>
            </button>
          </>
        }
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-9 flex flex-col gap-8 animate-page">
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-[30px] leading-[36px] tracking-[-0.03em] font-semibold text-[var(--kn-text)]">
              Workflows
            </h1>
            <p className="text-[13px] text-[var(--kn-text-muted)] mt-1">
              Build, schedule, and run multi-agent flows directly on your local machine.
            </p>
          </div>
          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full gloss-card text-[var(--kn-text-muted)] font-mono text-[11px] tabular-nums self-start sm:self-auto">
            <span className="w-2 h-2 rounded-full bg-[var(--kn-success)] animate-pulse" />
            <span>Daemon {portLabel}</span>
          </span>
        </section>

        {/* Flows List */}
        <section className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Flow status filter"
              className="inline-flex p-1 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] gap-1 self-start"
            >
              {(['all', 'published', 'draft'] as const).map((tab) => {
                const active = statusFilter === tab;
                const label = tab === 'all' ? 'All' : tab === 'published' ? 'Published' : 'Draft';
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setStatusFilter(tab)}
                    className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors ${
                      active
                        ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)] shadow-sm'
                        : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                    }`}
                  >
                    {label} ({counts[tab]})
                  </button>
                );
              })}
            </div>

            <label className="relative flex items-center w-full sm:w-64">
              <Search size={14} className="text-[var(--kn-text-muted)] absolute left-3 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search workflows..."
                className="kn-input pl-9 pr-3 py-1.5 text-[12px] placeholder-[var(--kn-text-muted)]"
              />
            </label>
          </div>

          <div className="rounded-2xl gloss-card divide-y divide-[var(--kn-outline-variant)] overflow-hidden">
            {flows.length === 0 ? (
              <div className="py-16 px-6 flex flex-col items-center justify-center text-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center text-[var(--kn-accent-soft)]">
                  <Workflow size={22} strokeWidth={1.6} />
                </div>
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--kn-text)]">No workflows yet</h2>
                  <p className="text-[12px] text-[var(--kn-text-muted)] mt-1 max-w-sm">
                    Create a blank agent workflow on the canvas or import an existing Kinatik JSON file.
                  </p>
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <button
                    type="button"
                    disabled={isReadonly}
                    onClick={onOpenImport}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[12px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-outline-strong)]"
                  >
                    <Upload size={13} />
                    <span>Import JSON</span>
                  </button>
                  <button
                    type="button"
                    disabled={isReadonly}
                    onClick={onCreateFlow}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg gloss-cta text-[12px] font-medium"
                  >
                    <Plus size={14} />
                    <span>Create Flow</span>
                  </button>
                </div>
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-10 text-center text-[13px] text-[var(--kn-text-muted)]">
                No workflows match the current filter.
              </div>
            ) : (
              filtered.map((flow) => (
                <article
                  key={flow.id}
                  onClick={() => void handleOpen(flow.id)}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.03] cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        flow.status === 'published' ? 'bg-[var(--kn-success)]' : 'bg-[var(--kn-warning)]'
                      }`}
                      title={flow.status}
                    />
                    <div className="min-w-0">
                      <h2 className="text-[14px] font-medium text-[var(--kn-text)] truncate">{flow.name}</h2>
                      <p className="text-[12px] text-[var(--kn-text-muted)] truncate">
                        {flow.triggerLabel} · {flow.nodeCount} nodes · {flow.mcpSummary}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <span
                      className={`px-2 py-0.5 rounded-full border font-mono text-[10px] uppercase ${
                        flow.status === 'published'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-[var(--kn-success)]'
                          : 'border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)]'
                      }`}
                    >
                      {flow.status}
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(openingFlowId)}
                      onClick={() => void handleOpen(flow.id, 'analytics')}
                      title="Flow analytics & tokens"
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--kn-text-muted)] hover:text-[var(--kn-accent-soft)] hover:bg-white/[0.06] border border-transparent hover:border-[var(--kn-outline-variant)] transition-colors disabled:opacity-40"
                    >
                      <BarChart3 size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(openingFlowId)}
                      onClick={() => void handleOpen(flow.id, 'editor')}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[var(--kn-surface-container)] text-[var(--kn-text)] border border-[var(--kn-outline-variant)] text-[12px] font-medium hover:border-[var(--kn-accent-soft)] transition-colors disabled:opacity-50"
                    >
                      {openingFlowId === flow.id ? (
                        <>
                          <Loader2 size={13} className="animate-spin" />
                          <span>Opening...</span>
                        </>
                      ) : (
                        <>
                          <span>Open</span>
                          <ArrowUpRight size={13} />
                        </>
                      )}
                    </button>
                    {!isReadonly && (
                      <button
                        type="button"
                        disabled={Boolean(openingFlowId)}
                        onClick={() => setDeleteTarget(flow)}
                        title="Delete workflow"
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--kn-text-muted)] hover:text-[var(--kn-error)] hover:bg-[var(--kn-error-container)] transition-colors disabled:opacity-40"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </article>
              ))
            )}
          </div>
        </section>
      </main>

      {deleteTarget && (
        <ConfirmDeleteFlowModal
          flowName={deleteTarget.name}
          onConfirm={() => onDeleteFlow(deleteTarget.id)}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
