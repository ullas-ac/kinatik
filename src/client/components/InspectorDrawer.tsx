import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Music,
  Paperclip,
  Play,
  PlusCircle,
  RefreshCw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppIntegrationKind,
  AppIntegrationRecord,
  ChatMatchMode,
  ConnectorAttachment,
  EmailRuleField,
  EmailRuleOperator,
  EmailTriggerRule,
  evaluateEmailRules,
  ExecutionRun,
  FlowEdge,
  FlowNode,
  LibraryItem,
  MAX_NODE_PORTS,
  McpConnectionRecord,
  ProviderConfig,
  TriggerType,
} from '../../shared/types';
import { uploadBrowserFiles } from '../api';
import { NodeGlyph } from './NodeGlyphs';

interface InspectorDrawerProps {
  node: FlowNode | null;
  allNodes?: FlowNode[];
  edges: FlowEdge[];
  providers: ProviderConfig[];
  libraryItems: LibraryItem[];
  mcpConnections?: McpConnectionRecord[];
  appIntegrations?: AppIntegrationRecord[];
  waStatus?: { status: string; phoneNumber: string | null };
  activeRun: ExecutionRun | null;
  canEdit: boolean;
  activeTab: 'config' | 'connectors' | 'tools' | 'run';
  onTabChange: (tab: 'config' | 'connectors' | 'tools' | 'run') => void;
  testingMcpNodeId?: string | null;
  onClose: () => void;
  onUpdateNode: (nodeId: string, patch: Partial<FlowNode>) => void;
  onUpdateEdge?: (edgeId: string, patch: Partial<FlowEdge>) => void;
  onDeleteEdge?: (edgeId: string) => void;
  onSaveTriggerRules?: (
    node: FlowNode
  ) => Promise<{ ok: boolean; message: string; warnings?: string[] }>;
  onDeleteNode: (nodeId: string) => void;
  onRunFromBlock: (nodeId: string) => void;
  onTestMcp: (node: FlowNode) => void;
  onOpenApiTester: (node: FlowNode) => void;
  onOpenConnections: () => void;
  onOpenModels: () => void;
}

function ToggleSwitch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex items-center justify-between gap-3 w-full py-1 text-left disabled:opacity-50"
    >
      <span className="text-[12px] text-[var(--kn-text)]">{label}</span>
      <span
        className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center ${
          checked ? 'bg-[var(--kn-accent)] justify-end' : 'bg-[var(--kn-surface-container)] justify-start'
        }`}
      >
        <span className="w-3.5 h-3.5 rounded-full bg-white shadow" />
      </span>
    </button>
  );
}

export function InspectorDrawer({
  node,
  allNodes = [],
  edges,
  providers,
  libraryItems,
  mcpConnections = [],
  appIntegrations = [],
  waStatus,
  activeRun,
  canEdit,
  activeTab,
  onTabChange,
  testingMcpNodeId = null,
  onClose,
  onUpdateNode,
  onUpdateEdge,
  onDeleteEdge,
  onSaveTriggerRules,
  onDeleteNode,
  onRunFromBlock,
  onTestMcp,
  onOpenApiTester,
  onOpenConnections,
  onOpenModels,
}: InspectorDrawerProps) {
  const [toolFilter, setToolFilter] = useState('');
  const [savingRules, setSavingRules] = useState(false);
  const [ruleValidation, setRuleValidation] = useState<{
    ok: boolean;
    message: string;
    warnings?: string[];
  } | null>(null);
  const [sampleOpen, setSampleOpen] = useState(false);
  const [sampleEmail, setSampleEmail] = useState({
    from: '',
    to: '',
    subject: 'test',
    body: 'run',
  });
  const [sampleMatchResult, setSampleMatchResult] = useState<boolean | null>(null);

  useEffect(() => {
    setRuleValidation(null);
    setSampleMatchResult(null);
  }, [node?.id, node?.triggerConfig]);

  const handleSaveRulesClick = async () => {
    if (!node || !onSaveTriggerRules) return;
    setSavingRules(true);
    try {
      const res = await onSaveTriggerRules(node);
      setRuleValidation(res);
    } finally {
      setSavingRules(false);
    }
  };
  const [waRecName, setWaRecName] = useState('');
  const [waRecPhone, setWaRecPhone] = useState('');
  const [uploadingAttach, setUploadingAttach] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const attachFileRef = useRef<HTMLInputElement | null>(null);

  // Keep all hooks unconditionally above early returns so selecting/deselecting blocks never violates React Rules of Hooks.
  const isMcp = node?.kind === 'mcp';

  const matchedMcpConn = useMemo(() => {
    if (!node || !isMcp) return undefined;
    const cfg = node.mcpConfig;
    return mcpConnections.find((c) => {
      if (cfg?.transport === 'http' && c.config.url && cfg.url) return c.config.url === cfg.url;
      if (cfg?.transport === 'stdio' && c.config.command && cfg.command) {
        return (
          c.config.command === cfg.command &&
          JSON.stringify(c.config.args ?? []) === JSON.stringify(cfg.args ?? [])
        );
      }
      return c.name === node.label;
    });
  }, [node, isMcp, mcpConnections]);

  const discoveredMcpTools = useMemo(() => {
    if (!node || !isMcp) return [];
    const nodeTools = node.mcpConfig?.discoveredTools;
    if (nodeTools && nodeTools.length > 0) return nodeTools;
    if (node.mcpConfig?.transport === 'whatsapp') {
      return ['whatsapp_send_template_bulk', 'whatsapp_send_message', 'whatsapp_list_recipients'];
    }
    return matchedMcpConn?.tools ?? [];
  }, [node, isMcp, matchedMcpConn]);

  const effectiveMcpEnabled = useMemo(() => {
    if (!node || !isMcp) return [];
    if (node.mcpConfig?.enabledTools !== undefined) return node.mcpConfig.enabledTools;
    return matchedMcpConn?.config.enabledTools ?? discoveredMcpTools;
  }, [node, isMcp, matchedMcpConn?.config.enabledTools, discoveredMcpTools]);

  const mcpEnabledSet = useMemo(() => new Set(effectiveMcpEnabled), [effectiveMcpEnabled]);

  if (!node) {
    return (
      <aside className="fixed top-[100px] right-4 bottom-4 w-[308px] rounded-2xl panel-surface p-4 flex flex-col gap-3 z-20">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">Inspector</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="w-7 h-7 rounded-lg text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06] flex items-center justify-center"
          >
            <X size={15} />
          </button>
        </div>
        <p className="text-[12px] text-[var(--kn-text-muted)]">
          Select a block on the canvas to configure its properties.
        </p>
      </aside>
    );
  }

  const isExternalChannelConnected = (kind: AppIntegrationKind): boolean => {
    const rec = appIntegrations.find((i) => i.kind === kind);
    if (kind === 'whatsapp') {
      return Boolean((rec?.enabled && rec.status === 'connected') || waStatus?.status === 'connected');
    }
    return Boolean(rec?.enabled && rec.status === 'connected');
  };

  const portsUsed = edges.filter((e) => e.from === node.id || e.to === node.id).length;
  const connectors = node.connectors ?? [];
  const isTrigger = node.kind === 'trigger';
  const isOutput = node.kind === 'output';
  const isAgent = node.kind === 'agent';
  const mcpEnabledCount = discoveredMcpTools.filter((t) => mcpEnabledSet.has(t)).length;

  const updateMcpNodeAllowedTools = (nextList: string[]) => {
    if (!canEdit) return;
    onUpdateNode(node.id, {
      mcpConfig: {
        ...(node.mcpConfig ?? { transport: 'stdio' as const }),
        enabledTools: nextList,
      },
    });
  };

  const attachableItems = libraryItems.filter((item) =>
    ['mcp', 'agents', 'skills', 'rules', 'prompts'].includes(item.category)
  );

  const toggleConnector = (item: LibraryItem) => {
    if (!canEdit) return;
    const exists = connectors.some((c) => c.id === item.id);
    if (exists) {
      onUpdateNode(node.id, { connectors: connectors.filter((c) => c.id !== item.id) });
      return;
    }
    const mappedKind: ConnectorAttachment['kind'] =
      item.category === 'mcp'
        ? 'mcp'
        : item.category === 'agents'
          ? 'sub_agent'
          : item.category === 'skills'
            ? 'skill'
            : item.category === 'rules'
              ? 'rule'
              : 'prompt';
    const next: ConnectorAttachment = {
      id: item.id,
      kind: mappedKind,
      label: item.label,
      shortCode: item.shortCode,
      content: item.fullText || item.systemPrompt || item.subtitle,
    };
    onUpdateNode(node.id, { connectors: [...connectors, next] });
  };

  const baseOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4180';
  const kindDisplay = isTrigger ? 'Input Trigger' : isOutput ? 'Output Trigger' : node.kind;

  // Input Trigger & Output Trigger stay focused on Config only (no Connectors clutter).
  const availableTabs = isAgent
    ? [
        { id: 'config' as const, label: 'Config' },
        { id: 'connectors' as const, label: `Connectors (${connectors.length})` },
        { id: 'run' as const, label: 'Trace' },
      ]
    : isMcp
      ? [
          { id: 'config' as const, label: 'Config' },
          {
            id: 'tools' as const,
            label:
              discoveredMcpTools.length > 0
                ? `Tools (${mcpEnabledCount}/${discoveredMcpTools.length})`
                : 'Tools',
          },
          { id: 'run' as const, label: 'Trace' },
        ]
      : [
          { id: 'config' as const, label: 'Config' },
          { id: 'run' as const, label: 'Trace' },
        ];

  const effectiveTab =
    activeTab === 'connectors' && !isAgent
      ? 'config'
      : activeTab === 'tools' && !isMcp
        ? 'config'
        : activeTab;

  const switchTriggerType = (nextType: TriggerType) => {
    const nextGlyph =
      nextType === 'whatsapp'
        ? 'whatsapp'
        : nextType === 'teams'
          ? 'teams'
          : nextType === 'slack'
            ? 'slack'
            : nextType === 'email'
              ? 'email'
              : nextType === 'schedule'
                ? 'schedule'
                : 'api';
    onUpdateNode(node.id, {
      glyph: nextGlyph,
      triggerConfig: {
        ...(node.triggerConfig ?? { type: nextType }),
        type: nextType,
        hookSlug: node.triggerConfig?.hookSlug || node.id,
        scheduleMode: node.triggerConfig?.scheduleMode || 'periodic',
        cron: node.triggerConfig?.cron || '0 8 * * *',
        messageMatchMode: node.triggerConfig?.messageMatchMode || 'contains',
        emailRuleMatch: node.triggerConfig?.emailRuleMatch || 'all',
        emailRules: node.triggerConfig?.emailRules || [],
        enabled: node.triggerConfig?.enabled ?? true,
      },
    });
  };

  return (
    <aside className="fixed top-[100px] right-4 bottom-4 w-[308px] rounded-2xl panel-surface p-4 pb-20 flex flex-col gap-3.5 overflow-y-auto z-20 animate-drawer-right">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center shrink-0">
            <NodeGlyph glyph={node.glyph} size={18} />
          </div>
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[var(--kn-text)] truncate">{node.label}</h2>
            <p className="font-mono text-[10px] text-[var(--kn-text-muted)] uppercase">
              {kindDisplay} · {portsUsed}/{MAX_NODE_PORTS} ports
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          {canEdit && (
            <button
              type="button"
              onClick={() => onDeleteNode(node.id)}
              title="Delete block"
              className="w-7 h-7 rounded-lg text-[var(--kn-text-muted)] hover:text-[var(--kn-error)] hover:bg-[var(--kn-error-container)] flex items-center justify-center transition-colors"
            >
              <Trash2 size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="w-7 h-7 rounded-lg text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06] flex items-center justify-center transition-colors"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Inspector Tabs */}
      <div
        role="tablist"
        aria-label="Inspector sections"
        className="flex items-center gap-4 border-b border-[var(--kn-outline-variant)]"
      >
        {availableTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={effectiveTab === t.id}
            onClick={() => onTabChange(t.id)}
            className={`pb-2 border-b-2 text-[11px] font-medium transition-colors ${
              effectiveTab === t.id
                ? 'border-[#818CF8] text-[var(--kn-text)]'
                : 'border-transparent text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {effectiveTab === 'config' && (
        <div className="flex flex-col gap-3.5">
          {/* Focused Input Trigger Options Only */}
          {isTrigger && (
            <section className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--kn-text-muted)]">Trigger Source</span>
                  <button
                    type="button"
                    onClick={onOpenConnections}
                    className="text-[10.5px] font-medium text-[var(--kn-accent-soft)] hover:underline"
                  >
                    Connections
                  </button>
                </div>
                <div className="grid grid-cols-3 p-1 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] gap-1">
                  {(
                    [
                      { id: 'api', label: 'API', ext: false },
                      { id: 'whatsapp', label: 'WhatsApp', ext: true },
                      { id: 'teams', label: 'Teams', ext: true },
                      { id: 'slack', label: 'Slack', ext: true },
                      { id: 'email', label: 'Email', ext: true },
                      { id: 'schedule', label: 'Schedule', ext: false },
                    ] as const
                  ).map((opt) => {
                    const active = (node.triggerConfig?.type ?? 'api') === opt.id;
                    const connected = !opt.ext || isExternalChannelConnected(opt.id as AppIntegrationKind);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canEdit || !connected}
                        title={
                          connected
                            ? opt.label
                            : `${opt.label} is not turned on / connected — enable it in Connections first`
                        }
                        onClick={() => switchTriggerType(opt.id)}
                        className={`py-1.5 px-1 rounded-lg text-[11px] font-medium transition-colors flex flex-col items-center leading-tight ${
                          active
                            ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)] shadow-sm'
                            : connected
                              ? 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                              : 'text-[var(--kn-text-muted)]/45 opacity-55'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {opt.ext && !connected && (
                          <span className="text-[8.5px] uppercase tracking-wider font-mono text-[var(--kn-warning)]">
                            Off
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {(() => {
                  const curType = node.triggerConfig?.type;
                  if (
                    (curType === 'whatsapp' || curType === 'teams' || curType === 'slack' || curType === 'email') &&
                    !isExternalChannelConnected(curType)
                  ) {
                    return (
                      <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10.5px] text-amber-300 flex items-center justify-between gap-2">
                        <span>
                          <strong className="capitalize">{curType}</strong> is turned off or disconnected.
                        </span>
                        <button
                          type="button"
                          onClick={onOpenConnections}
                          className="shrink-0 px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-[10px] font-semibold"
                        >
                          Enable
                        </button>
                      </div>
                    );
                  }
                  return null;
                })()}
              </div>

              {(node.triggerConfig?.type ?? 'api') === 'schedule' ? (
                <>
                  <div className="grid grid-cols-2 p-0.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] gap-0.5">
                    {(['periodic', 'once'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          onUpdateNode(node.id, {
                            triggerConfig: { ...(node.triggerConfig ?? { type: 'schedule' }), scheduleMode: m },
                          })
                        }
                        className={`py-1 rounded-lg text-[11px] font-medium capitalize transition-colors ${
                          (node.triggerConfig?.scheduleMode ?? 'periodic') === m
                            ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)]'
                            : 'text-[var(--kn-text-muted)]'
                        }`}
                      >
                        {m === 'once' ? 'One-time' : 'Periodic'}
                      </button>
                    ))}
                  </div>
                  {(node.triggerConfig?.scheduleMode ?? 'periodic') === 'periodic' ? (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-[var(--kn-text-muted)]">Cron Expression</span>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={node.triggerConfig?.cron ?? '0 8 * * *'}
                        onChange={(e) =>
                          onUpdateNode(node.id, {
                            triggerConfig: { ...(node.triggerConfig ?? { type: 'schedule' }), cron: e.target.value },
                          })
                        }
                        className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                      />
                    </label>
                  ) : (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-[var(--kn-text-muted)]">Run At</span>
                      <input
                        type="datetime-local"
                        disabled={!canEdit}
                        value={node.triggerConfig?.runAt ?? ''}
                        onChange={(e) =>
                          onUpdateNode(node.id, {
                            triggerConfig: { ...(node.triggerConfig ?? { type: 'schedule' }), runAt: e.target.value },
                          })
                        }
                        className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                      />
                    </label>
                  )}
                  <ToggleSwitch
                    checked={Boolean(node.triggerConfig?.enabled)}
                    disabled={!canEdit}
                    label="Enable background schedule"
                    onChange={(enabled) =>
                      onUpdateNode(node.id, {
                        triggerConfig: { ...(node.triggerConfig ?? { type: 'schedule' }), enabled },
                      })
                    }
                  />
                </>
              ) : node.triggerConfig?.type === 'whatsapp' ||
                node.triggerConfig?.type === 'teams' ||
                node.triggerConfig?.type === 'slack' ? (
                <>
                  <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-emerald-500/25 text-[11px] text-[var(--kn-text)] flex items-start gap-2">
                    <CheckCircle2 size={14} className="text-[var(--kn-success)] shrink-0 mt-0.5" />
                    <span>
                      Mandatory confirmation: matching messages trigger a reply asking the sender to confirm with{' '}
                      <strong className="font-mono">YES</strong> before starting.
                    </span>
                  </div>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-[var(--kn-text-muted)]">Message Match Mode</span>
                    <select
                      disabled={!canEdit}
                      value={node.triggerConfig?.messageMatchMode ?? 'contains'}
                      onChange={(e) =>
                        onUpdateNode(node.id, {
                          triggerConfig: {
                            ...(node.triggerConfig ?? { type: 'whatsapp' }),
                            messageMatchMode: e.target.value as ChatMatchMode,
                          },
                        })
                      }
                      className="kn-input px-2.5 py-1.5 text-[11px]"
                    >
                      <option value="any">Any message</option>
                      <option value="contains">Contains phrase</option>
                      <option value="exact">Exact match</option>
                      <option value="starts_with">Starts with prefix</option>
                      <option value="regex">Regular expression</option>
                    </select>
                  </label>

                  {(node.triggerConfig?.messageMatchMode ?? 'contains') !== 'any' && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-[var(--kn-text-muted)]">Trigger Message Pattern</span>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={node.triggerConfig?.messagePattern ?? ''}
                        onChange={(e) =>
                          onUpdateNode(node.id, {
                            triggerConfig: {
                              ...(node.triggerConfig ?? { type: 'whatsapp' }),
                              messagePattern: e.target.value,
                            },
                          })
                        }
                        placeholder="e.g. run report or /deploy"
                        className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                      />
                    </label>
                  )}

                  {node.triggerConfig?.type === 'whatsapp' ? (
                    <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-text-muted)] flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--kn-text)]">Default Connected Number</span>
                        <span
                          className={`font-mono text-[10px] ${
                            waStatus?.status === 'connected' ? 'text-[var(--kn-success)]' : 'text-[var(--kn-warning)]'
                          }`}
                        >
                          {waStatus?.status === 'connected' && waStatus.phoneNumber
                            ? `+${waStatus.phoneNumber}`
                            : 'Not paired'}
                        </span>
                      </div>
                      <span className="text-[10.5px]">
                        Your connected WhatsApp number is used automatically for both receiving instructions and replying.
                      </span>
                    </div>
                  ) : (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-[var(--kn-text-muted)]">Sender / Channel Filter (Optional)</span>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={node.triggerConfig?.senderFilter ?? ''}
                        onChange={(e) =>
                          onUpdateNode(node.id, {
                            triggerConfig: {
                              ...(node.triggerConfig ?? { type: 'slack' }),
                              senderFilter: e.target.value,
                            },
                          })
                        }
                        placeholder="Leave blank for any sender"
                        className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                      />
                    </label>
                  )}

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-[var(--kn-text-muted)]">Confirmation Prompt (Optional)</span>
                    <textarea
                      rows={2}
                      disabled={!canEdit}
                      value={node.triggerConfig?.confirmationPrompt ?? ''}
                      onChange={(e) =>
                        onUpdateNode(node.id, {
                          triggerConfig: {
                            ...(node.triggerConfig ?? { type: 'whatsapp' }),
                            confirmationPrompt: e.target.value,
                          },
                        })
                      }
                      placeholder='Default: Confirm running workflow "{flow}" for "{message}"? Reply YES to start.'
                      className="kn-input px-2.5 py-1.5 text-[11px]"
                    />
                  </label>

                  <ToggleSwitch
                    checked={node.triggerConfig?.enabled !== false}
                    disabled={!canEdit}
                    label={`Listen on ${
                      node.triggerConfig?.type === 'whatsapp'
                        ? 'WhatsApp'
                        : node.triggerConfig?.type === 'teams'
                          ? 'Teams'
                          : 'Slack'
                    }`}
                    onChange={(enabled) =>
                      onUpdateNode(node.id, {
                        triggerConfig: {
                          ...(node.triggerConfig ?? { type: 'whatsapp' }),
                          enabled,
                        },
                      })
                    }
                  />
                  <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[10px] text-[var(--kn-text-muted)] break-all">
                    Webhook: POST {baseOrigin}/api/hooks/{node.triggerConfig?.type}/{node.triggerConfig?.hookSlug ?? node.id}
                  </div>
                  {canEdit && onSaveTriggerRules && (
                    <button
                      type="button"
                      disabled={savingRules}
                      onClick={() => void handleSaveRulesClick()}
                      className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] hover:border-[var(--kn-accent-soft)] text-[11.5px] font-medium text-[var(--kn-text)] disabled:opacity-50"
                    >
                      {savingRules ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                      <span>{savingRules ? 'Saving & Validating...' : 'Save & Validate Rule'}</span>
                    </button>
                  )}
                  {ruleValidation && (
                    <div
                      className={`p-2.5 rounded-xl border text-[11px] flex flex-col gap-1 ${
                        ruleValidation.ok
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                          : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                      }`}
                    >
                      <div className="flex items-start gap-1.5 font-medium">
                        {ruleValidation.ok ? (
                          <CheckCircle2 size={13} className="shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                        )}
                        <span>{ruleValidation.message}</span>
                      </div>
                      {(ruleValidation.warnings ?? []).map((w, idx) => (
                        <p key={idx} className="text-[10.5px] text-amber-300 pl-4">
                          {w}
                        </p>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={onOpenConnections}
                    className="py-2 px-3 rounded-xl gloss-cta text-[11px] font-medium"
                  >
                    Manage Connection Settings
                  </button>
                </>
              ) : node.triggerConfig?.type === 'email' ? (
                <>
                  <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-text-muted)] leading-[1.45]">
                    Flexible Email rules — <strong className="text-[var(--kn-text)]">incoming emails arriving in your connected INBOX</strong> trigger immediately with <strong className="text-[var(--kn-text)]">no confirmation</strong> (emails you send out to others in Sent Mail are not polled).
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] text-[var(--kn-text-muted)]">Rule Matching</span>
                    <div className="grid grid-cols-2 p-0.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] gap-0.5">
                      {(
                        [
                          { id: 'all', label: 'Match ALL (AND)' },
                          { id: 'any', label: 'Match ANY (OR)' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          disabled={!canEdit}
                          onClick={() =>
                            onUpdateNode(node.id, {
                              triggerConfig: { ...(node.triggerConfig ?? { type: 'email' }), emailRuleMatch: m.id },
                            })
                          }
                          className={`py-1 rounded-lg text-[11px] font-medium transition-colors ${
                            (node.triggerConfig?.emailRuleMatch ?? 'all') === m.id
                              ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)]'
                              : 'text-[var(--kn-text-muted)]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(() => {
                    const allRules = node.triggerConfig?.emailRules ?? [];
                    const primaryFrom =
                      allRules.find((r) => r.id === 'er_primary_from') ?? allRules.find((r) => r.field === 'from');
                    const primarySubject =
                      allRules.find((r) => r.id === 'er_primary_subject') ?? allRules.find((r) => r.field === 'subject');
                    const extraRules = allRules.filter((r) => r !== primaryFrom && r !== primarySubject);

                    const upsertPrimaryField = (
                      targetId: 'er_primary_from' | 'er_primary_subject',
                      field: 'from' | 'subject',
                      existing: EmailTriggerRule | undefined,
                      patch: Partial<EmailTriggerRule>
                    ) => {
                      const nextRule: EmailTriggerRule = existing
                        ? { ...existing, ...patch }
                        : { id: targetId, field, operator: 'contains', value: '', ...patch };
                      const nextRules = existing
                        ? allRules.map((r) => (r === existing ? nextRule : r))
                        : [...allRules, nextRule];
                      onUpdateNode(node.id, {
                        triggerConfig: {
                          ...(node.triggerConfig ?? { type: 'email' }),
                          emailRules: nextRules,
                        },
                      });
                    };

                    const renderOperatorRow = (
                      rule: EmailTriggerRule | undefined,
                      placeholder: string,
                      onPatch: (patch: Partial<EmailTriggerRule>) => void
                    ) => (
                      <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <select
                            disabled={!canEdit}
                            value={rule?.operator ?? 'contains'}
                            onChange={(e) => onPatch({ operator: e.target.value as EmailRuleOperator })}
                            className="kn-input px-2 py-1 text-[11px] flex-1"
                          >
                            <option value="contains">Contains</option>
                            <option value="not_contains">Not contains</option>
                            <option value="equals">Equals</option>
                            <option value="starts_with">Starts with</option>
                            <option value="ends_with">Ends with</option>
                            <option value="regex">Regex</option>
                          </select>
                          <button
                            type="button"
                            disabled={!canEdit}
                            title="Case sensitive"
                            onClick={() => onPatch({ caseSensitive: !rule?.caseSensitive })}
                            className={`px-2 py-1 rounded-lg border font-mono text-[10px] ${
                              rule?.caseSensitive
                                ? 'border-[var(--kn-accent-soft)] text-[var(--kn-text)] bg-white/[0.08]'
                                : 'border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)]'
                            }`}
                          >
                            Aa
                          </button>
                        </div>
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={rule?.value ?? ''}
                          onChange={(e) => onPatch({ value: e.target.value })}
                          placeholder={placeholder}
                          className="kn-input px-2 py-1 font-mono text-[11px]"
                        />
                      </div>
                    );

                    return (
                      <div className="flex flex-col gap-3">
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-[var(--kn-text)]">From (Sender)</span>
                            <span className="text-[10px] text-[var(--kn-text-muted)]">Optional</span>
                          </div>
                          {renderOperatorRow(
                            primaryFrom,
                            'Any sender (e.g. client@company.com)',
                            (patch) => upsertPrimaryField('er_primary_from', 'from', primaryFrom, patch)
                          )}
                        </div>

                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-[var(--kn-text)]">Subject</span>
                            <span className="text-[10px] text-[var(--kn-text-muted)]">Optional</span>
                          </div>
                          {renderOperatorRow(
                            primarySubject,
                            'Any subject (e.g. Invoice, deploy, test)',
                            (patch) => upsertPrimaryField('er_primary_subject', 'subject', primarySubject, patch)
                          )}
                        </div>

                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-[var(--kn-text-muted)]">
                              Additional Filters (Body / Extra)
                            </span>
                            {canEdit && (
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextRule: EmailTriggerRule = {
                                      id: `er_body_${Date.now().toString(36)}`,
                                      field: 'body',
                                      operator: 'contains',
                                      value: '',
                                    };
                                    onUpdateNode(node.id, {
                                      triggerConfig: {
                                        ...(node.triggerConfig ?? { type: 'email' }),
                                        emailRules: [...allRules, nextRule],
                                      },
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--kn-accent-soft)] hover:underline"
                                >
                                  <PlusCircle size={12} />
                                  <span>Add Body Filter</span>
                                </button>
                              </div>
                            )}
                          </div>

                          {extraRules.length === 0 ? (
                            <p className="text-[10.5px] text-[var(--kn-text-muted)] px-2.5 py-2 rounded-xl border border-dashed border-[var(--kn-outline-variant)] text-center">
                              No additional body/custom filters (optional). Click &ldquo;Add Body Filter&rdquo; if you also want to filter email content.
                            </p>
                          ) : (
                            extraRules.map((rule) => {
                              const patchRule = (patch: Partial<EmailTriggerRule>) => {
                                onUpdateNode(node.id, {
                                  triggerConfig: {
                                    ...(node.triggerConfig ?? { type: 'email' }),
                                    emailRules: allRules.map((r) => (r.id === rule.id ? { ...r, ...patch } : r)),
                                  },
                                });
                              };
                              return (
                                <div
                                  key={rule.id}
                                  className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-1.5"
                                >
                                  <div className="flex items-center gap-1.5">
                                    <select
                                      disabled={!canEdit}
                                      value={rule.field}
                                      onChange={(e) => patchRule({ field: e.target.value as EmailRuleField })}
                                      className="kn-input px-2 py-1 text-[11px] flex-1"
                                    >
                                      <option value="body">Body</option>
                                      <option value="from">From (Extra)</option>
                                      <option value="subject">Subject (Extra)</option>
                                      <option value="any">Any Inbound Field</option>
                                      {rule.field === 'to' && <option value="to">To (Legacy / Alias only)</option>}
                                    </select>
                                    <select
                                      disabled={!canEdit}
                                      value={rule.operator}
                                      onChange={(e) => patchRule({ operator: e.target.value as EmailRuleOperator })}
                                      className="kn-input px-2 py-1 text-[11px] flex-1"
                                    >
                                      <option value="contains">Contains</option>
                                      <option value="not_contains">Not contains</option>
                                      <option value="equals">Equals</option>
                                      <option value="starts_with">Starts with</option>
                                      <option value="ends_with">Ends with</option>
                                      <option value="regex">Regex</option>
                                    </select>
                                    {canEdit && (
                                      <button
                                        type="button"
                                        title="Remove filter"
                                        onClick={() =>
                                          onUpdateNode(node.id, {
                                            triggerConfig: {
                                              ...(node.triggerConfig ?? { type: 'email' }),
                                              emailRules: allRules.filter((r) => r.id !== rule.id),
                                            },
                                          })
                                        }
                                        className="text-[var(--kn-text-muted)] hover:text-[var(--kn-error)] p-1"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    )}
                                  </div>
                                  {rule.field === 'to' && (
                                    <p className="text-[10px] text-amber-300 leading-snug">
                                      Only incoming INBOX mail is polled — outbound Sent mail will not match &ldquo;To&rdquo;. Remove this or use From / Subject / Body above.
                                    </p>
                                  )}
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      disabled={!canEdit}
                                      value={rule.value}
                                      onChange={(e) => patchRule({ value: e.target.value })}
                                      placeholder={
                                        rule.field === 'body'
                                          ? 'Body text (e.g. run or approved)'
                                          : 'Value (e.g. urgent or @client.com)'
                                      }
                                      className="kn-input px-2 py-1 font-mono text-[11px] flex-1"
                                    />
                                    <button
                                      type="button"
                                      disabled={!canEdit}
                                      title="Case sensitive"
                                      onClick={() => patchRule({ caseSensitive: !rule.caseSensitive })}
                                      className={`px-2 py-1 rounded-lg border font-mono text-[10px] ${
                                        rule.caseSensitive
                                          ? 'border-[var(--kn-accent-soft)] text-[var(--kn-text)] bg-white/[0.08]'
                                          : 'border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)]'
                                      }`}
                                    >
                                      Aa
                                    </button>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  <ToggleSwitch
                    checked={node.triggerConfig?.enabled !== false}
                    disabled={!canEdit}
                    label="Listen for matching inbound emails"
                    onChange={(enabled) =>
                      onUpdateNode(node.id, {
                        triggerConfig: {
                          ...(node.triggerConfig ?? { type: 'email' }),
                          enabled,
                        },
                      })
                    }
                  />
                  <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[10px] text-[var(--kn-text-muted)] break-all">
                    Webhook: POST {baseOrigin}/api/hooks/email/{node.triggerConfig?.hookSlug ?? node.id}
                  </div>

                  {canEdit && onSaveTriggerRules && (
                    <button
                      type="button"
                      disabled={savingRules}
                      onClick={() => void handleSaveRulesClick()}
                      className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl gloss-cta text-[11.5px] font-medium disabled:opacity-50"
                    >
                      {savingRules ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                      <span>{savingRules ? 'Saving & Validating...' : 'Save & Validate Rules'}</span>
                    </button>
                  )}

                  {ruleValidation && (
                    <div
                      className={`p-2.5 rounded-xl border text-[11px] flex flex-col gap-1 ${
                        ruleValidation.ok
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                          : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                      }`}
                    >
                      <div className="flex items-start gap-1.5 font-medium">
                        {ruleValidation.ok ? (
                          <CheckCircle2 size={13} className="shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                        )}
                        <span>{ruleValidation.message}</span>
                      </div>
                      {(ruleValidation.warnings ?? []).map((w, idx) => (
                        <p key={idx} className="text-[10.5px] text-amber-300 pl-4">
                          {w}
                        </p>
                      ))}
                    </div>
                  )}

                  <div className="rounded-xl border border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)] p-2.5 flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => setSampleOpen((v) => !v)}
                      className="text-left text-[11px] font-medium text-[var(--kn-accent-soft)] hover:underline"
                    >
                      {sampleOpen ? 'Hide Sample Email Tester' : 'Test Rules with a Sample Email'}
                    </button>
                    {sampleOpen && (
                      <div className="flex flex-col gap-1.5">
                        <input
                          type="text"
                          placeholder="From (e.g. sender@gmail.com)"
                          value={sampleEmail.from}
                          onChange={(e) => {
                            setSampleEmail((s) => ({ ...s, from: e.target.value }));
                            setSampleMatchResult(null);
                          }}
                          className="kn-input px-2 py-1 text-[11px]"
                        />
                        {(node.triggerConfig?.emailRules ?? []).some((r) => r.field === 'to') && (
                          <input
                            type="text"
                            placeholder="To (forwarding alias)"
                            value={sampleEmail.to}
                            onChange={(e) => {
                              setSampleEmail((s) => ({ ...s, to: e.target.value }));
                              setSampleMatchResult(null);
                            }}
                            className="kn-input px-2 py-1 text-[11px]"
                          />
                        )}
                        <input
                          type="text"
                          placeholder="Subject"
                          value={sampleEmail.subject}
                          onChange={(e) => {
                            setSampleEmail((s) => ({ ...s, subject: e.target.value }));
                            setSampleMatchResult(null);
                          }}
                          className="kn-input px-2 py-1 text-[11px]"
                        />
                        <input
                          type="text"
                          placeholder="Body snippet"
                          value={sampleEmail.body}
                          onChange={(e) => {
                            setSampleEmail((s) => ({ ...s, body: e.target.value }));
                            setSampleMatchResult(null);
                          }}
                          className="kn-input px-2 py-1 text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => setSampleMatchResult(evaluateEmailRules(node.triggerConfig, sampleEmail))}
                          className="py-1.5 px-2.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)]"
                        >
                          Check Rule Match
                        </button>
                        {sampleMatchResult !== null && (
                          <p
                            className={`text-[11px] font-medium ${
                              sampleMatchResult ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          >
                            {sampleMatchResult
                              ? 'MATCHED — an incoming email with these details will trigger this workflow.'
                              : 'DID NOT MATCH — incoming email does not satisfy the configured rules above.'}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={onOpenConnections}
                    className="py-2 px-3 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)]"
                  >
                    Configure Email (IMAP / SMTP)
                  </button>
                </>
              ) : (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-[var(--kn-text-muted)]">Endpoint Slug</span>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={node.triggerConfig?.hookSlug ?? node.id}
                      onChange={(e) =>
                        onUpdateNode(node.id, {
                          triggerConfig: {
                            ...(node.triggerConfig ?? { type: 'api' }),
                            hookSlug: e.target.value,
                          },
                        })
                      }
                      className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                    />
                  </label>
                  <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[10px] text-[var(--kn-text-muted)] break-all">
                    POST {baseOrigin}/api/hooks/{node.triggerConfig?.hookSlug ?? node.id}
                  </div>
                  <ToggleSwitch
                    checked={Boolean(node.triggerConfig?.requireApiKey)}
                    disabled={!canEdit}
                    label="Require Workspace API Key"
                    onChange={(requireApiKey) =>
                      onUpdateNode(node.id, {
                        triggerConfig: {
                          ...(node.triggerConfig ?? { type: 'api' }),
                          requireApiKey,
                        },
                      })
                    }
                  />
                  <button
                    type="button"
                    onClick={() => onOpenApiTester(node)}
                    className="py-2 px-3 rounded-xl gloss-cta text-[11px] font-medium"
                  >
                    Send Test HTTP Request
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => onRunFromBlock(node.id)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--kn-surface-container)] text-[var(--kn-text)] border border-[var(--kn-outline-variant)] text-[12px] font-medium hover:border-[var(--kn-accent-soft)] transition-colors"
              >
                <Play size={13} className="text-emerald-400" />
                <span>Run from Input Trigger</span>
              </button>
            </section>
          )}

          {/* Focused Output Trigger Options Only */}
          {isOutput && (
            <section className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--kn-text-muted)]">Output Destination</span>
                  <button
                    type="button"
                    onClick={onOpenConnections}
                    className="text-[10.5px] font-medium text-[var(--kn-accent-soft)] hover:underline"
                  >
                    Connections
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'log', label: 'Studio Logs', ext: false },
                      { id: 'whatsapp', label: 'WhatsApp', ext: true },
                      { id: 'teams', label: 'Teams', ext: true },
                      { id: 'slack', label: 'Slack', ext: true },
                      { id: 'email', label: 'Email', ext: true },
                      { id: 'webhook', label: 'API Webhook', ext: false },
                    ] as const
                  ).map((ch) => {
                    const active = (node.outputTarget ?? 'log') === ch.id;
                    const connected = !ch.ext || isExternalChannelConnected(ch.id as AppIntegrationKind);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        disabled={!canEdit || !connected}
                        title={
                          connected
                            ? ch.label
                            : `${ch.label} is turned off / not connected — enable it in Connections first`
                        }
                        onClick={() =>
                          onUpdateNode(node.id, {
                            outputTarget: ch.id,
                            glyph:
                              ch.id === 'whatsapp'
                                ? 'whatsapp'
                                : ch.id === 'email'
                                  ? 'email'
                                  : ch.id === 'teams'
                                    ? 'teams'
                                    : ch.id === 'slack'
                                      ? 'slack'
                                      : 'output',
                          })
                        }
                        className={`px-2.5 py-2 rounded-xl border text-[11px] font-medium text-left transition-colors flex items-center justify-between gap-1 ${
                          active
                            ? 'bg-white/[0.08] border-[var(--kn-accent-soft)] text-[var(--kn-text)]'
                            : connected
                              ? 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                              : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)]/45 opacity-55'
                        }`}
                      >
                        <span>{ch.label}</span>
                        {ch.ext && !connected && (
                          <span className="text-[8.5px] uppercase tracking-wider font-mono text-[var(--kn-warning)]">
                            Off
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {(() => {
                  const curOut = node.outputTarget ?? 'log';
                  if (
                    (curOut === 'whatsapp' || curOut === 'teams' || curOut === 'slack' || curOut === 'email') &&
                    !isExternalChannelConnected(curOut)
                  ) {
                    return (
                      <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10.5px] text-amber-300 flex items-center justify-between gap-2">
                        <span>
                          <strong className="capitalize">{curOut}</strong> delivery is disabled or disconnected.
                        </span>
                        <button
                          type="button"
                          onClick={onOpenConnections}
                          className="shrink-0 px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-[10px] font-semibold"
                        >
                          Enable
                        </button>
                      </div>
                    );
                  }
                  return null;
                })()}
              </div>

              {node.outputTarget === 'whatsapp' && (
                <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-text-muted)] flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--kn-text)]">Default WhatsApp Account</span>
                    <span
                      className={`font-mono text-[10px] ${
                        waStatus?.status === 'connected' ? 'text-[var(--kn-success)]' : 'text-[var(--kn-warning)]'
                      }`}
                    >
                      {waStatus?.status === 'connected' && waStatus.phoneNumber
                        ? `+${waStatus.phoneNumber}`
                        : 'Not paired'}
                    </span>
                  </div>
                  <p className="text-[10.5px]">
                    Replies and generated assets are sent to your connected WhatsApp number automatically. For multi-recipient AI broadcasts, attach a <strong className="text-[var(--kn-text)]">WhatsApp Connector</strong> block to an Agent.
                  </p>
                  {waStatus?.status !== 'connected' && (
                    <button
                      type="button"
                      onClick={onOpenConnections}
                      className="py-1.5 px-2.5 rounded-lg gloss-cta text-[11px] font-medium self-start"
                    >
                      Pair WhatsApp in Connections
                    </button>
                  )}
                </div>
              )}

              {node.outputTarget === 'webhook' && (
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[var(--kn-text-muted)]">Destination Webhook URL</span>
                  <input
                    type="url"
                    disabled={!canEdit}
                    value={node.outputWebhookUrl ?? ''}
                    onChange={(e) => onUpdateNode(node.id, { outputWebhookUrl: e.target.value })}
                    placeholder="https://example.com/webhook"
                    className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                  />
                </label>
              )}
            </section>
          )}

          {/* Non-Trigger Nodes (Agent, MCP, Skill, Rule, Prompt) */}
          {!isTrigger && !isOutput && (
            <>
              <button
                type="button"
                onClick={() => onRunFromBlock(node.id)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--kn-surface-container)] text-[var(--kn-text)] border border-[var(--kn-outline-variant)] text-[12px] font-medium hover:border-[var(--kn-accent-soft)] transition-colors"
              >
                <Play size={13} className="text-emerald-400" />
                <span>Run from this block</span>
              </button>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[var(--kn-text-muted)]">Block Label</span>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={node.label}
                  onChange={(e) => onUpdateNode(node.id, { label: e.target.value })}
                  className="kn-input px-2.5 py-1.5 text-[12px]"
                />
              </label>
            </>
          )}

          {isAgent && (
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-medium text-[var(--kn-text-muted)] uppercase tracking-wider">
                  Connected Model
                </h3>
                <button
                  type="button"
                  onClick={onOpenModels}
                  className="text-[11px] font-medium text-[var(--kn-accent-soft)] hover:underline"
                >
                  Manage Models
                </button>
              </div>

              <select
                disabled={!canEdit}
                value={node.providerId ?? providers[0]?.id ?? ''}
                onChange={(e) => onUpdateNode(node.id, { providerId: e.target.value })}
                className="kn-input px-2.5 py-2 text-[12px]"
              >
                {providers.length === 0 ? (
                  <option value="">No connected models yet</option>
                ) : (
                  providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.model}
                    </option>
                  ))
                )}
              </select>

              {providers.length === 0 && (
                <button
                  type="button"
                  onClick={onOpenModels}
                  className="py-2 px-3 rounded-xl gloss-cta text-[11px] font-medium"
                >
                  Manage Models
                </button>
              )}

              {/* Per-Agent LLM generation parameters: Temperature, Top P, and Max Output Tokens */}
              <div className="mt-2 pt-3 border-t border-[var(--kn-outline-variant)] flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-medium text-[var(--kn-text-muted)] uppercase tracking-wider">
                    Model Parameters
                  </h3>
                  {(node.temperature !== undefined || node.topP !== undefined || node.maxOutputTokens !== undefined) &&
                    canEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateNode(node.id, {
                            temperature: undefined,
                            topP: undefined,
                            maxOutputTokens: undefined,
                          })
                        }
                        className="text-[10.5px] font-medium text-[var(--kn-accent-soft)] hover:underline"
                      >
                        Reset
                      </button>
                    )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="text-[var(--kn-text)]">Temperature</span>
                    <span className="font-mono text-[11px] text-[var(--kn-accent-soft)] tabular-nums">
                      {(node.temperature ?? 0.2).toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    disabled={!canEdit}
                    value={node.temperature ?? 0.2}
                    onChange={(e) => onUpdateNode(node.id, { temperature: Number(e.target.value) })}
                    className="w-full accent-[var(--kn-accent)] cursor-pointer disabled:cursor-not-allowed"
                  />
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        { v: 0, label: '0.0 Exact' },
                        { v: 0.2, label: '0.2 Crisp' },
                        { v: 0.7, label: '0.7 Ideas' },
                        { v: 1.0, label: '1.0 High' },
                      ] as const
                    ).map((preset) => {
                      const active = Math.abs((node.temperature ?? 0.2) - preset.v) < 0.01;
                      return (
                        <button
                          key={preset.v}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => onUpdateNode(node.id, { temperature: preset.v })}
                          className={`py-1 rounded-md border text-[10px] font-mono transition-colors ${
                            active
                              ? 'border-[var(--kn-accent-soft)] bg-white/[0.08] text-[var(--kn-text)]'
                              : 'border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] text-[var(--kn-text)]">Top P (Nucleus)</span>
                  <select
                    disabled={!canEdit}
                    value={node.topP === undefined ? '' : String(node.topP)}
                    onChange={(e) =>
                      onUpdateNode(node.id, { topP: e.target.value === '' ? undefined : Number(e.target.value) })
                    }
                    className="kn-input !w-auto px-2.5 py-1 text-[11px] font-mono"
                  >
                    <option value="">Default</option>
                    <option value="0.5">0.50</option>
                    <option value="0.8">0.80</option>
                    <option value="0.9">0.90</option>
                    <option value="0.95">0.95</option>
                    <option value="1">1.00</option>
                  </select>
                </label>

                <label className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] text-[var(--kn-text)]">Max Output Tokens</span>
                  <select
                    disabled={!canEdit}
                    value={node.maxOutputTokens === undefined ? '' : String(node.maxOutputTokens)}
                    onChange={(e) =>
                      onUpdateNode(node.id, {
                        maxOutputTokens: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                    className="kn-input !w-auto px-2.5 py-1 text-[11px] font-mono"
                  >
                    <option value="">Provider default</option>
                    <option value="512">512</option>
                    <option value="1024">1,024</option>
                    <option value="2048">2,048</option>
                    <option value="4096">4,096</option>
                    <option value="8192">8,192</option>
                    <option value="16384">16,384</option>
                  </select>
                </label>
              </div>

              {/* Anti-infinite-loop guards: cap per-Agent tool turns and per-edge Feedback cycles */}
              <div className="mt-2 pt-3 border-t border-[var(--kn-outline-variant)] flex flex-col gap-2.5">
                <h3 className="text-[11px] font-medium text-[var(--kn-text-muted)] uppercase tracking-wider">
                  Loop &amp; Turn Limits
                </h3>

                <label className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] text-[var(--kn-text)]">Max AI Tool Turns</span>
                  <select
                    disabled={!canEdit}
                    value={node.maxTurns ?? 8}
                    onChange={(e) => onUpdateNode(node.id, { maxTurns: Number(e.target.value) })}
                    className="kn-input !w-auto px-2.5 py-1 text-[11px] font-mono"
                  >
                    <option value={1}>1 turn</option>
                    <option value={2}>2 turns</option>
                    <option value={3}>3 turns</option>
                    <option value={5}>5 turns</option>
                    <option value={8}>8 turns (default)</option>
                    <option value={12}>12 turns</option>
                    <option value={16}>16 turns</option>
                  </select>
                </label>

                {(() => {
                  const fbEdges = edges.filter(
                    (e) => e.edgeKind === 'feedback' && (e.from === node.id || e.to === node.id)
                  );
                  if (fbEdges.length === 0) {
                    return (
                      <p className="text-[10.5px] text-[var(--kn-text-muted)]">
                        No Feedback loops connected. Connect the rose Feedback dot (↺) to upstream Agents to add revision cycles with a max limit.
                      </p>
                    );
                  }
                  const labelOf = (id: string) => allNodes.find((n) => n.id === id)?.label ?? id;
                  return (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11px] text-[var(--kn-text-muted)]">
                        Feedback Connections ({fbEdges.length})
                      </span>
                      {fbEdges.map((fb) => {
                        const isSender = fb.from === node.id;
                        const peerLabel = isSender ? labelOf(fb.to) : labelOf(fb.from);
                        return (
                          <div
                            key={fb.id}
                            className="p-2 rounded-xl bg-[var(--kn-surface-lowest)] border border-rose-500/25 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-[11px] font-medium text-[var(--kn-text)] truncate">
                                {isSender ? `→ ${peerLabel}` : `← ${peerLabel}`}
                              </p>
                              <p className="text-[10px] text-[var(--kn-text-muted)]">
                                {isSender ? 'Sends feedback to' : 'Receives feedback from'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <select
                                disabled={!canEdit || !onUpdateEdge}
                                value={Math.max(1, fb.maxFeedbackLoops ?? 1)}
                                onChange={(e) =>
                                  onUpdateEdge?.(fb.id, { maxFeedbackLoops: Math.max(1, Number(e.target.value)) })
                                }
                                title="Maximum feedback iterations (min 1x)"
                                className="kn-input !w-auto px-2 py-1 text-[10.5px] font-mono"
                              >
                                {[1, 2, 3, 4, 5, 8, 10].map((n) => (
                                  <option key={n} value={n}>
                                    {n}x {n === 1 ? '(min)' : 'loops'}
                                  </option>
                                ))}
                              </select>
                              {canEdit && onDeleteEdge && (
                                <button
                                  type="button"
                                  title="Disconnect Feedback"
                                  onClick={() => onDeleteEdge(fb.id)}
                                  className="p-1 rounded-md text-[var(--kn-text-muted)] hover:text-[var(--kn-error)]"
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </section>
          )}

          {(node.kind === 'prompt' || node.kind === 'rule' || node.kind === 'skill') && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-[var(--kn-text-muted)]">Instructions / Content</span>
              <textarea
                rows={4}
                disabled={!canEdit}
                value={node.fullText ?? node.preview ?? ''}
                onChange={(e) =>
                  onUpdateNode(node.id, {
                    fullText: e.target.value,
                    preview: e.target.value.slice(0, 68),
                  })
                }
                className="kn-input px-2.5 py-2 text-[12px]"
              />
            </label>
          )}

          {node.kind === 'attachment' && (
            <section
              className="flex flex-col gap-2.5"
              onDragOver={(e) => {
                if (!canEdit || !e.dataTransfer.types.includes('Files')) return;
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={async (e) => {
                const files = Array.from(e.dataTransfer.files ?? []);
                if (!canEdit || files.length === 0) return;
                e.preventDefault();
                e.stopPropagation();
                setAttachError(null);
                setUploadingAttach(true);
                try {
                  const uploaded = await uploadBrowserFiles(files);
                  const existing = node.attachments ?? [];
                  onUpdateNode(node.id, { attachments: [...existing, ...uploaded] });
                } catch (err) {
                  setAttachError(err instanceof Error ? err.message : String(err));
                } finally {
                  setUploadingAttach(false);
                }
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--kn-text-muted)]">
                  Attached Files ({(node.attachments ?? []).length})
                </span>
                <input
                  ref={attachFileRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={async (e: ChangeEvent<HTMLInputElement>) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    if (files.length === 0 || !canEdit) return;
                    setAttachError(null);
                    setUploadingAttach(true);
                    try {
                      const uploaded = await uploadBrowserFiles(files);
                      const existing = node.attachments ?? [];
                      onUpdateNode(node.id, { attachments: [...existing, ...uploaded] });
                    } catch (err) {
                      setAttachError(err instanceof Error ? err.message : String(err));
                    } finally {
                      setUploadingAttach(false);
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={!canEdit || uploadingAttach}
                  onClick={() => attachFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-50"
                >
                  {uploadingAttach ? <Loader2 size={12} className="animate-spin" /> : <Paperclip size={12} />}
                  <span>{uploadingAttach ? 'Uploading...' : 'Add Files'}</span>
                </button>
              </div>

              {attachError && <div className="text-[11px] text-rose-400">{attachError}</div>}

              {(node.attachments ?? []).length === 0 ? (
                <p className="p-3 rounded-xl border border-dashed border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-text-muted)] text-center">
                  Drop any file here (PDF, docs, code, audio, video, images, archives) — shown as filename boxes only.
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {(node.attachments ?? []).map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)]"
                      title={att.name}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {att.kind === 'image' ? (
                          <ImageIcon size={13} className="text-sky-400 shrink-0" />
                        ) : att.kind === 'video' ? (
                          <Film size={13} className="text-violet-400 shrink-0" />
                        ) : att.kind === 'audio' ? (
                          <Music size={13} className="text-amber-400 shrink-0" />
                        ) : (
                          <FileText size={13} className="text-emerald-400 shrink-0" />
                        )}
                        <span className="text-[11px] font-medium text-[var(--kn-text)] truncate">
                          {att.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-mono uppercase text-[var(--kn-text-muted)]">
                          {att.kind} · {Math.max(1, Math.round(att.sizeBytes / 1024))} KB
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            aria-label={`Remove ${att.name}`}
                            onClick={() =>
                              onUpdateNode(node.id, {
                                attachments: (node.attachments ?? []).filter((x) => x.id !== att.id),
                              })
                            }
                            className="p-1 rounded hover:bg-[var(--kn-surface-high)] text-[var(--kn-text-muted)]"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {node.kind === 'mcp' && node.mcpConfig?.transport === 'whatsapp' && (
            <section className="flex flex-col gap-3">
              <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[var(--kn-text)]">WhatsApp Session</p>
                  <p className="font-mono text-[10px] text-[var(--kn-text-muted)] truncate">
                    {waStatus?.status === 'connected' && waStatus.phoneNumber
                      ? `Paired · +${waStatus.phoneNumber}`
                      : 'Not paired — pair via QR in Connections'}
                  </p>
                </div>
                {waStatus?.status !== 'connected' && (
                  <button
                    type="button"
                    onClick={onOpenConnections}
                    className="shrink-0 px-2.5 py-1 rounded-lg gloss-cta text-[10px] font-medium"
                  >
                    Pair
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--kn-text-muted)]">
                    Broadcast Recipients ({(node.mcpConfig.whatsappRecipients ?? []).length})
                  </span>
                </div>
                <p className="text-[10px] text-[var(--kn-text-muted)]">
                  Add contacts here so the connected Agent can generate a <code className="font-mono">{'{{name}}'}</code> template and send to multiple people at once.
                </p>

                {canEdit && (
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={waRecName}
                      onChange={(e) => setWaRecName(e.target.value)}
                      placeholder="Name"
                      className="kn-input px-2 py-1 text-[11px] w-[90px]"
                    />
                    <input
                      type="text"
                      value={waRecPhone}
                      onChange={(e) => setWaRecPhone(e.target.value)}
                      placeholder="+919876543210"
                      className="kn-input px-2 py-1 font-mono text-[11px] flex-1 min-w-0"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const phone = waRecPhone.trim();
                        if (!phone) return;
                        const nextList = [
                          ...(node.mcpConfig?.whatsappRecipients ?? []),
                          { ...(waRecName.trim() ? { name: waRecName.trim() } : {}), phone },
                        ];
                        onUpdateNode(node.id, {
                          mcpConfig: {
                            ...(node.mcpConfig ?? { transport: 'whatsapp' }),
                            transport: 'whatsapp',
                            whatsappRecipients: nextList,
                          },
                        });
                        setWaRecName('');
                        setWaRecPhone('');
                      }}
                      className="px-2.5 py-1 rounded-lg gloss-cta text-[11px] font-medium shrink-0"
                    >
                      Add
                    </button>
                  </div>
                )}

                {(node.mcpConfig.whatsappRecipients ?? []).length > 0 && (
                  <div className="flex flex-col gap-1 max-h-[160px] overflow-y-auto pr-0.5">
                    {(node.mcpConfig.whatsappRecipients ?? []).map((rec, idx) => (
                      <div
                        key={`${rec.phone}-${idx}`}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {rec.name && (
                            <span className="text-[11px] font-medium text-[var(--kn-text)] truncate">
                              {rec.name}
                            </span>
                          )}
                          <span className="font-mono text-[10.5px] text-[var(--kn-text-muted)] truncate">
                            {rec.phone}
                          </span>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            aria-label={`Remove ${rec.phone}`}
                            onClick={() => {
                              const nextList = (node.mcpConfig?.whatsappRecipients ?? []).filter((_, i) => i !== idx);
                              onUpdateNode(node.id, {
                                mcpConfig: {
                                  ...(node.mcpConfig ?? { transport: 'whatsapp' }),
                                  transport: 'whatsapp',
                                  whatsappRecipients: nextList,
                                },
                              });
                            }}
                            className="p-0.5 text-[var(--kn-text-muted)] hover:text-[var(--kn-error)]"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-[var(--kn-text-muted)]">Template Guidance (Optional)</span>
                <textarea
                  rows={3}
                  disabled={!canEdit}
                  value={node.mcpConfig.whatsappTemplateHint ?? ''}
                  onChange={(e) =>
                    onUpdateNode(node.id, {
                      mcpConfig: {
                        ...(node.mcpConfig ?? { transport: 'whatsapp' }),
                        transport: 'whatsapp',
                        whatsappTemplateHint: e.target.value,
                      },
                    })
                  }
                  placeholder="e.g. Generate a warm order confirmation message greeting {{name}} concisely."
                  className="kn-input px-2.5 py-1.5 text-[11px]"
                />
              </label>

              <button
                type="button"
                disabled={testingMcpNodeId === node.id}
                onClick={() => onTestMcp(node)}
                className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-50 transition-colors"
              >
                {testingMcpNodeId === node.id ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    <span>Checking WhatsApp...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw size={11} />
                    <span>Verify WhatsApp Connector</span>
                  </>
                )}
              </button>

              <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[var(--kn-text)]">
                    {mcpEnabledCount} of {discoveredMcpTools.length} tools allowed
                  </p>
                  <p className="text-[10px] text-[var(--kn-text-muted)] truncate">
                    Single send, bulk templates &amp; recipients lookup.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onTabChange('tools')}
                  className="shrink-0 px-2.5 py-1 rounded-lg gloss-cta text-[10px] font-medium"
                >
                  Manage Tools
                </button>
              </div>
            </section>
          )}

          {node.kind === 'mcp' && node.mcpConfig?.transport !== 'whatsapp' && (
            <section className="flex flex-col gap-2.5">
              <h3 className="text-[11px] font-medium text-[var(--kn-text-muted)] uppercase tracking-wider">
                MCP Transport
              </h3>
              <div className="grid grid-cols-2 gap-1">
                {(['stdio', 'http'] as const).map((tr) => (
                  <button
                    key={tr}
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      onUpdateNode(node.id, {
                        mcpConfig: { ...(node.mcpConfig ?? { transport: tr }), transport: tr },
                      })
                    }
                    className={`py-1 rounded-lg font-mono text-[11px] uppercase border transition-colors ${
                      (node.mcpConfig?.transport ?? 'stdio') === tr
                        ? 'border-[var(--kn-accent-soft)] text-[var(--kn-text)] bg-white/[0.06]'
                        : 'border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)]'
                    }`}
                  >
                    {tr}
                  </button>
                ))}
              </div>
              {(node.mcpConfig?.transport ?? 'stdio') === 'stdio' ? (
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[var(--kn-text-muted)]">Command &amp; Args</span>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={`${node.mcpConfig?.command ?? ''} ${(node.mcpConfig?.args ?? []).join(' ')}`.trim()}
                    onChange={(e) => {
                      const parts = e.target.value.split(/\s+/).filter(Boolean);
                      onUpdateNode(node.id, {
                        mcpConfig: {
                          ...(node.mcpConfig ?? { transport: 'stdio' }),
                          transport: 'stdio',
                          command: parts[0] ?? '',
                          args: parts.slice(1),
                        },
                      });
                    }}
                    className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                  />
                </label>
              ) : (
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[var(--kn-text-muted)]">Remote MCP URL</span>
                  <input
                    type="url"
                    disabled={!canEdit}
                    value={node.mcpConfig?.url ?? ''}
                    onChange={(e) =>
                      onUpdateNode(node.id, {
                        mcpConfig: { ...(node.mcpConfig ?? { transport: 'http' }), transport: 'http', url: e.target.value },
                      })
                    }
                    className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                  />
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-[var(--kn-text-muted)]">Tool Name (Optional)</span>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={node.mcpConfig?.toolName ?? ''}
                  onChange={(e) =>
                    onUpdateNode(node.id, {
                      mcpConfig: { ...(node.mcpConfig ?? { transport: 'stdio' }), toolName: e.target.value },
                    })
                  }
                  placeholder="Leave blank to discover tools"
                  className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                />
              </label>
              <button
                type="button"
                disabled={testingMcpNodeId === node.id}
                onClick={() => onTestMcp(node)}
                className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-50 transition-colors"
              >
                {testingMcpNodeId === node.id ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    <span>Discovering Tools...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw size={11} />
                    <span>Test MCP Connection</span>
                  </>
                )}
              </button>

              {discoveredMcpTools.length > 0 ? (
                <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-[var(--kn-text)]">
                      {mcpEnabledCount} of {discoveredMcpTools.length} tools allowed
                    </p>
                    <p className="text-[10px] text-[var(--kn-text-muted)] truncate">
                      Scoped specifically to this MCP block &amp; its connected agent.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onTabChange('tools')}
                    className="shrink-0 px-2.5 py-1 rounded-lg gloss-cta text-[10px] font-medium"
                  >
                    Manage Tools
                  </button>
                </div>
              ) : (
                <p className="text-[10px] text-[var(--kn-text-muted)]">
                  Click <strong>Test MCP Connection</strong> above to load available tools for this block.
                </p>
              )}
            </section>
          )}
        </div>
      )}

      {effectiveTab === 'tools' && isMcp && (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[12px] font-semibold text-[var(--kn-text)]">
                Available Tools ({mcpEnabledCount}/{discoveredMcpTools.length})
              </h3>
              <p className="text-[10px] text-[var(--kn-text-muted)]">
                Only checked tools are sent to the Agent wired to this MCP block.
              </p>
            </div>
            <button
              type="button"
              disabled={testingMcpNodeId === node.id}
              onClick={() => onTestMcp(node)}
              title="Re-run Test MCP & refresh tool list"
              className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[10px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-50"
            >
              {testingMcpNodeId === node.id ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
              <span>Test MCP</span>
            </button>
          </div>

          {discoveredMcpTools.length === 0 ? (
            <div className="p-4 rounded-xl bg-[var(--kn-surface-lowest)] border border-dashed border-[var(--kn-outline-variant)] text-center flex flex-col items-center gap-2">
              <p className="text-[11px] text-[var(--kn-text-muted)]">
                No tools discovered yet for this MCP block.
              </p>
              <button
                type="button"
                disabled={testingMcpNodeId === node.id}
                onClick={() => onTestMcp(node)}
                className="px-3 py-1.5 rounded-lg gloss-cta text-[11px] font-medium"
              >
                {testingMcpNodeId === node.id ? 'Testing...' : 'Test MCP & Load Tools'}
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <label className="relative flex-1 flex items-center">
                  <Search size={12} className="text-[var(--kn-text-muted)] absolute left-2.5 pointer-events-none" />
                  <input
                    type="search"
                    value={toolFilter}
                    onChange={(e) => setToolFilter(e.target.value)}
                    placeholder="Filter tools..."
                    className="kn-input pl-7 pr-2.5 py-1 text-[11px] w-full"
                  />
                </label>
                {canEdit && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateMcpNodeAllowedTools([...discoveredMcpTools])}
                      className="px-2 py-1 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[10px] font-medium text-[var(--kn-accent-soft)] hover:border-[var(--kn-accent-soft)]"
                    >
                      Check All
                    </button>
                    <button
                      type="button"
                      onClick={() => updateMcpNodeAllowedTools([])}
                      className="px-2 py-1 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[10px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                    >
                      Uncheck All
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-1 max-h-[380px] overflow-y-auto pr-0.5">
                {discoveredMcpTools
                  .filter((t) => !toolFilter.trim() || t.toLowerCase().includes(toolFilter.trim().toLowerCase()))
                  .map((toolName) => {
                    const checked = mcpEnabledSet.has(toolName);
                    return (
                      <label
                        key={toolName}
                        className={`px-2.5 py-2 rounded-xl border flex items-center gap-2.5 cursor-pointer transition-colors ${
                          checked
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-[var(--kn-text)]'
                            : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] opacity-75 hover:opacity-100'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={checked}
                          onChange={() => {
                            const next = checked
                              ? effectiveMcpEnabled.filter((x) => x !== toolName)
                              : [...effectiveMcpEnabled, toolName];
                            updateMcpNodeAllowedTools(discoveredMcpTools.filter((x) => next.includes(x)));
                          }}
                          className="accent-emerald-500 w-3.5 h-3.5 rounded shrink-0 cursor-pointer"
                        />
                        <span className="font-mono text-[11px] truncate">{toolName}</span>
                      </label>
                    );
                  })}
              </div>
            </>
          )}
        </div>
      )}

      {effectiveTab === 'connectors' && isAgent && (
        <div className="flex flex-col gap-2.5">
          <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-1">
            <ToggleSwitch
              checked={node.localTools === undefined || node.localTools.includes('terminal_exec')}
              disabled={!canEdit}
              label="Built-in Terminal (terminal_exec)"
              onChange={(enabled) =>
                onUpdateNode(node.id, {
                  // Undefined enables default terminal access; empty array disables local shell access for this agent.
                  localTools: enabled ? undefined : [],
                })
              }
            />
            <p className="text-[10px] leading-[14px] text-[var(--kn-text-muted)]">
              Lets this agent create, read, rename files &amp; run shell commands natively (~65 tokens/turn, no Filesystem MCP needed).
            </p>
          </div>

          <p className="text-[11px] text-[var(--kn-text-muted)]">
            Attach external MCP servers, sub-agents, skills, rules, or saved prompts to this block&apos;s attachment ports.
          </p>
          {attachableItems.length === 0 ? (
            <p className="py-6 text-center text-[11px] text-[var(--kn-text-muted)]">
              Create blocks in the left panel to attach them here.
            </p>
          ) : (
            attachableItems.map((item) => {
              const attached = connectors.some((c) => c.id === item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleConnector(item)}
                  className={`p-2 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors ${
                    attached
                      ? 'bg-white/[0.06] border-[var(--kn-accent-soft)]'
                      : 'bg-transparent border-[var(--kn-outline-variant)] hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-[var(--kn-surface-container)] flex items-center justify-center shrink-0">
                      <NodeGlyph glyph={item.glyph} size={14} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium text-[var(--kn-text)] truncate">{item.label}</p>
                      <p className="font-mono text-[10px] text-[var(--kn-text-muted)] uppercase">{item.category}</p>
                    </div>
                  </div>
                  {attached ? (
                    <CheckCircle2 size={15} className="text-[var(--kn-accent-soft)] shrink-0" />
                  ) : (
                    <PlusCircle size={15} className="text-[var(--kn-text-muted)] shrink-0" />
                  )}
                </button>
              );
            })
          )}
        </div>
      )}

      {effectiveTab === 'run' && (
        <div className="flex flex-col gap-2">
          {!activeRun ? (
            <p className="text-[12px] text-[var(--kn-text-muted)]">
              No execution trace yet. Run the flow or open the bottom Logs terminal.
            </p>
          ) : (
            <>
              {activeRun.steps
                .filter((s) => s.nodeId === node.id)
                .map((s) => (
                  <div
                    key={s.nodeId}
                    className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium uppercase text-[var(--kn-text-muted)]">
                        {s.status}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--kn-success)] tabular-nums">
                        {s.latencyMs} ms
                      </span>
                    </div>
                    {s.inputPreview && (
                      <p className="font-mono text-[10px] text-[var(--kn-text-muted)] break-words">
                        in: {s.inputPreview}
                      </p>
                    )}
                    {s.outputPreview && (
                      <p className="font-mono text-[10px] text-[var(--kn-text)] whitespace-pre-wrap break-words">
                        out: {s.outputPreview}
                      </p>
                    )}
                    {s.error && <p className="font-mono text-[10px] text-[var(--kn-error)]">{s.error}</p>}
                  </div>
                ))}
            </>
          )}
        </div>
      )}
    </aside>
  );
}
