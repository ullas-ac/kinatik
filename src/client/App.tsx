import {
  BarChart3,
  Download,
  FileText,
  Loader2,
  Moon,
  PanelLeft,
  PanelRight,
  Play,
  Share2,
  SkipForward,
  SlidersHorizontal,
  Square,
  Sun,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppIntegrationRecord,
  EdgeKind,
  ExecutionRun,
  FlowAsset,
  FlowEdge,
  FlowListItem,
  FlowNode,
  FlowRecord,
  hasForwardPath,
  isValidEdgePair,
  LibraryItem,
  MAX_NODE_PORTS,
  McpConnectionRecord,
  ProviderConfig,
  validateFeedbackConnection,
  validateTriggerRules,
  WorkspaceApiKey,
  WorkspaceUser,
} from '../shared/types';
import {
  api,
  setActiveUserHeader,
  setSessionTokenHeader,
  subscribeFlowStream,
  subscribeRunStream,
  uploadBrowserFiles,
} from './api';
import { AccountPage } from './components/AccountPage';
import { AppPage } from './components/AppHeader';
import { AuthScreen } from './components/AuthScreen';
import { BrandLogo } from './components/BrandLogo';
import { ConnectionsPage } from './components/ConnectionsPage';
import { FlowAnalytics } from './components/FlowAnalytics';
import { FlowsOverview } from './components/FlowsOverview';
import { InspectorDrawer } from './components/InspectorDrawer';
import { LibraryPage } from './components/LibraryPage';
import { LogsTerminal } from './components/LogsTerminal';
import {
  ApiWebhookModal,
  ExportModal,
  ImportModal,
  NewFlowModal,
} from './components/Modals';
import { SidebarRail } from './components/SidebarRail';
import { WorkflowCanvas } from './components/WorkflowCanvas';

export function App() {
  const [view, setView] = useState<AppPage>('overview');
  const [flows, setFlows] = useState<FlowListItem[]>([]);
  const [currentFlow, setCurrentFlow] = useState<FlowRecord | null>(null);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [assets, setAssets] = useState<FlowAsset[]>([]);
  const [mcpConnections, setMcpConnections] = useState<McpConnectionRecord[]>([]);
  const [appIntegrations, setAppIntegrations] = useState<AppIntegrationRecord[]>([]);
  const [waStatus, setWaStatus] = useState<{ status: string; phoneNumber: string | null }>({
    status: 'disconnected',
    phoneNumber: null,
  });
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [apiKeys, setApiKeys] = useState<WorkspaceApiKey[]>([]);
  const [users, setUsers] = useState<WorkspaceUser[]>([]);
  const [activeUserId, setActiveUserId] = useState<string>('');
  const [sessionUser, setSessionUser] = useState<WorkspaceUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [hasPasswordAccounts, setHasPasswordAccounts] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  // Side panels and logs terminal start closed so the canvas stays spacious on load.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [studioTab, setStudioTab] = useState<'editor' | 'analytics'>('editor');
  const [isMaximized, setIsMaximized] = useState(false);
  const [startingRun, setStartingRun] = useState(false);
  const [stoppingRun, setStoppingRun] = useState(false);
  const [exportingFlow, setExportingFlow] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'config' | 'connectors' | 'tools' | 'run'>('config');
  const [testingMcpNodeId, setTestingMcpNodeId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [dryRun, setDryRun] = useState(false);
  const [activeRun, setActiveRun] = useState<ExecutionRun | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [exportJson, setExportJson] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [showNewFlow, setShowNewFlow] = useState(false);
  const [triggerTesterNode, setTriggerTesterNode] = useState<FlowNode | null>(null);
  const [dismissedDownloadRunId, setDismissedDownloadRunId] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const streamCleanupRef = useRef<(() => void) | null>(null);
  const startingRunRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3200);
  }, []);

  const refreshSettings = useCallback(async () => {
    const settings = await api.getSettings();
    setProviders(settings.providers);
    setApiKeys(settings.apiKeys);
    setUsers(settings.users);
    const chosenId = settings.activeUserId || settings.users[0]?.id || '';
    setActiveUserId(chosenId);
    setActiveUserHeader(chosenId);
    setTheme(settings.theme);
  }, []);

  const refreshOverview = useCallback(async () => {
    const data = await api.getOverview();
    setFlows(data.flows);
  }, []);

  const refreshStudioCatalog = useCallback(async () => {
    const [libData, mcpData, assetsData, waData, appsData] = await Promise.all([
      api.listLibrary(),
      api.getMcpConnections(),
      api.listAssets(),
      api.getWhatsAppStatus().catch(() => ({ status: 'disconnected', phoneNumber: null })),
      api.getAppIntegrations().catch(() => ({ integrations: [] as AppIntegrationRecord[] })),
    ]);
    setLibraryItems(libData.items);
    setMcpConnections(mcpData.connections);
    setAssets(assetsData.assets);
    setWaStatus({ status: waData.status, phoneNumber: waData.phoneNumber });
    setAppIntegrations(appsData.integrations);
  }, []);

  useEffect(() => {
    if (view === 'studio') {
      void refreshStudioCatalog();
    }
  }, [view, refreshStudioCatalog]);

  useEffect(() => {
    void (async () => {
      try {
        const [authState, settings] = await Promise.all([api.getAuthMe(), api.getSettings()]);
        setTheme(settings.theme);
        setHasPasswordAccounts(authState.hasPasswordAccounts);
        if (authState.user) {
          setSessionUser(authState.user);
          await Promise.all([refreshOverview(), refreshStudioCatalog(), refreshSettings()]);
        } else {
          setSessionTokenHeader('');
          setSessionUser(null);
        }
      } finally {
        setAuthChecked(true);
      }
    })();
    return () => {
      streamCleanupRef.current?.();
    };
  }, [refreshOverview, refreshStudioCatalog, refreshSettings]);

  const handleAuthenticated = useCallback(
    async (user: WorkspaceUser, sessionToken: string) => {
      setSessionTokenHeader(sessionToken);
      setActiveUserHeader(user.id);
      setSessionUser(user);
      setHasPasswordAccounts(true);
      setView('overview');
      await Promise.all([refreshOverview(), refreshStudioCatalog(), refreshSettings()]);
    },
    [refreshOverview, refreshStudioCatalog, refreshSettings]
  );

  const handleSignOut = useCallback(async () => {
    await api.logout().catch(() => {});
    setSessionTokenHeader('');
    setActiveUserHeader('');
    setSessionUser(null);
    setCurrentFlow(null);
    const authState = await api.getAuthMe().catch(() => ({ user: null, hasPasswordAccounts: true }));
    setHasPasswordAccounts(authState.hasPasswordAccounts);
  }, []);

  // Keep root <html> element synchronized with active theme so CSS light-dark() and overscroll backgrounds match.
  useEffect(() => {
    document.documentElement.classList.toggle('light-mode', theme === 'light');
  }, [theme]);

  const applyRunUpdate = useCallback(
    (incoming: ExecutionRun) => {
      setActiveRun((curr) => {
        // Ignore late SSE events from an older run once a newer execution has started.
        if (curr && curr.id !== incoming.id && incoming.startedAt < curr.startedAt && curr.status === 'running') {
          return curr;
        }
        return incoming;
      });
      if (incoming.status === 'running') {
        setLogsOpen(true);
      }
      if (incoming.status === 'completed' || incoming.status === 'error' || incoming.status === 'stopped') {
        void refreshOverview();
      }
    },
    [refreshOverview]
  );

  // Listen to live background runs (WhatsApp, Slack, Teams, Email, Schedule) for the currently opened flow
  // so Studio nodes animate and Logs stream in real time without manual page refresh.
  useEffect(() => {
    const flowId = currentFlow?.id;
    if (!flowId) return;
    return subscribeFlowStream(flowId, applyRunUpdate);
  }, [currentFlow?.id, applyRunUpdate]);

  const activeUser =
    users.find((u) => u.id === activeUserId) ?? sessionUser ?? users[0] ?? null;
  const canEdit = !activeUser || activeUser.role === 'admin' || activeUser.role === 'editor';

  const openFlowInStudio = async (id: string, tab: 'editor' | 'analytics' = 'editor') => {
    const [{ flow }, { runs }] = await Promise.all([api.getFlow(id), api.listRuns(id)]);
    setCurrentFlow(flow);
    setSelectedNodeId(null);
    setDrawerOpen(false);
    setInspectorOpen(false);
    setIsMaximized(false);
    setStudioTab(tab);
    setActiveRun(runs[0] ?? null);
    setView('studio');
  };

  /**
   * Unified top-level router for Flows, Studio, Library, Connections, and Account pages.
   * Opening Studio automatically loads the most recent flow when none is selected yet.
   */
  const handleNavigate = (page: AppPage) => {
    if (page === 'overview') {
      setView('overview');
      void refreshOverview();
      return;
    }
    if (page === 'studio') {
      if (currentFlow) {
        setView('studio');
      } else if (flows[0]) {
        void openFlowInStudio(flows[0].id);
      }
      return;
    }
    setView(page);
  };

  const toggleTheme = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    await api.savePreferences({ theme: next });
  };

  const persistFlow = useCallback(
    (next: FlowRecord) => {
      setCurrentFlow(next);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(async () => {
        try {
          await api.saveFlow(next);
          void refreshOverview();
        } catch (err) {
          showToast(err instanceof Error ? err.message : String(err));
        }
      }, 250);
    },
    [refreshOverview, showToast]
  );

  const attachRunStream = (run: ExecutionRun) => {
    streamCleanupRef.current?.();
    setActiveRun(run);
    setLogsOpen(true);
    streamCleanupRef.current = subscribeRunStream(run.id, applyRunUpdate);
  };

  /** Cancel any queued autosave timer and save immediately before starting execution. */
  const flushAndSaveFlow = async (flow: FlowRecord) => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await api.saveFlow(flow);
  };

  /** Validate that any selected external Output Trigger channel is enabled & connected before launching. */
  const validateOutputDestinations = (flow: FlowRecord): string | null => {
    for (const n of flow.nodes) {
      if (n.kind !== 'output') continue;
      const target = n.outputTarget ?? 'log';
      if (target === 'whatsapp' || target === 'teams' || target === 'slack' || target === 'email') {
        const rec = appIntegrations.find((i) => i.kind === target);
        const ready =
          target === 'whatsapp'
            ? Boolean((rec?.enabled && rec.status === 'connected') || waStatus.status === 'connected')
            : Boolean(rec?.enabled && rec.status === 'connected');
        if (!ready) {
          return `Output Trigger "${n.label}" targets ${target}, which is turned off or disconnected. Enable it in Connections first.`;
        }
      } else if (target === 'webhook' && !/^https?:\/\//i.test((n.outputWebhookUrl ?? '').trim())) {
        return `Output Trigger "${n.label}" is set to API Webhook without a valid http(s) URL.`;
      }
    }
    return null;
  };

  const handleRunOneShot = async () => {
    if (!currentFlow || startingRunRef.current || activeRun?.status === 'running') return;
    if (!dryRun) {
      const connErr = validateOutputDestinations(currentFlow);
      if (connErr) {
        showToast(connErr);
        return;
      }
    }
    startingRunRef.current = true;
    setStartingRun(true);
    try {
      await flushAndSaveFlow(currentFlow);
      const { run } = await api.runFlow(currentFlow.id, { mode: 'one_shot', dryRun });
      attachRunStream(run);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      startingRunRef.current = false;
      setStartingRun(false);
    }
  };

  const handleStepNext = async () => {
    if (!currentFlow || startingRunRef.current || activeRun?.status === 'running') return;
    startingRunRef.current = true;
    setStartingRun(true);
    try {
      if (activeRun && activeRun.flowId === currentFlow.id && activeRun.status === 'paused') {
        const { run } = await api.stepRun(activeRun.id);
        applyRunUpdate(run);
        if (run.currentStepIndex >= 0 && run.order[run.currentStepIndex]) {
          setSelectedNodeId(run.order[run.currentStepIndex]);
        }
      } else {
        if (!dryRun) {
          const connErr = validateOutputDestinations(currentFlow);
          if (connErr) {
            showToast(connErr);
            return;
          }
        }
        await flushAndSaveFlow(currentFlow);
        const { run } = await api.runFlow(currentFlow.id, { mode: 'step', dryRun });
        attachRunStream(run);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      startingRunRef.current = false;
      setStartingRun(false);
    }
  };

  const handleRunFromBlock = async (nodeId: string) => {
    if (!currentFlow || startingRunRef.current || activeRun?.status === 'running') return;
    if (!dryRun) {
      const connErr = validateOutputDestinations(currentFlow);
      if (connErr) {
        showToast(connErr);
        return;
      }
    }
    startingRunRef.current = true;
    setStartingRun(true);
    try {
      await flushAndSaveFlow(currentFlow);
      const { run } = await api.runFlow(currentFlow.id, {
        mode: 'from_block',
        startNodeId: nodeId,
        dryRun,
      });
      attachRunStream(run);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      startingRunRef.current = false;
      setStartingRun(false);
    }
  };

  const handleStopRun = async () => {
    if ((!currentFlow && !activeRun) || stoppingRun) return;
    setStoppingRun(true);
    streamCleanupRef.current?.();
    streamCleanupRef.current = null;
    try {
      const res = currentFlow
        ? await api.stopFlowRuns(currentFlow.id)
        : await api.stopRun(activeRun!.id);
      if (res.run) {
        setActiveRun(res.run);
      } else if (activeRun) {
        setActiveRun({ ...activeRun, status: 'stopped' });
      }
      showToast('Execution stopped.');
      void refreshOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setStoppingRun(false);
    }
  };

  /** Add a standalone Attachment card to the canvas (optionally pre-populated & auto-wired to an Agent). */
  const handleAddAttachmentNode = useCallback(
    (attachedFiles: FlowAsset[] = [], x?: number, y?: number, wireToAgentId?: string) => {
      if (!currentFlow || !canEdit) return;
      const idx = currentFlow.nodes.length + 1;
      const targetAgent =
        (wireToAgentId ? currentFlow.nodes.find((n) => n.id === wireToAgentId) : undefined) ??
        (x == null && y == null
          ? currentFlow.nodes.find((n) => n.id === selectedNodeId && n.kind === 'agent') ??
            currentFlow.nodes.find((n) => n.kind === 'agent')
          : undefined);
      const id = `att_${Date.now().toString(36)}_${idx}`;
      const node: FlowNode = {
        id,
        kind: 'attachment',
        shape: 'card',
        label: attachedFiles.length === 1 ? attachedFiles[0].name : 'Attachment',
        shortCode: 'FILE',
        glyph: 'attachment',
        x: x ?? (targetAgent ? targetAgent.x - 40 : 420 + (idx % 4) * 90),
        y: y ?? (targetAgent ? targetAgent.y - 185 : 220 + (idx % 3) * 90),
        attachments: attachedFiles,
      };

      const nextEdges = [...currentFlow.edges];
      if (wireToAgentId && targetAgent) {
        const usedAtt = new Set(currentFlow.edges.filter((e) => e.to === wireToAgentId).map((e) => e.toHandle));
        const freeAttPort =
          ['att_4', 'att_5', 'att_6', 'att_1', 'att_2', 'att_3'].find((h) => !usedAtt.has(h)) ?? 'att_4';
        nextEdges.push({
          id: `e_${Date.now().toString(36)}`,
          from: id,
          to: wireToAgentId,
          fromHandle: 'att_out',
          toHandle: freeAttPort,
          label: 'FILE',
          dashed: true,
          color: '#FBBF24',
        });
      }

      setSelectedNodeId(id);
      persistFlow({ ...currentFlow, nodes: [...currentFlow.nodes, node], edges: nextEdges });
    },
    [currentFlow, canEdit, selectedNodeId, persistFlow]
  );

  /** Upload OS files dropped onto the browser canvas, a node, or the Attachments panel. */
  const handleUploadFiles = useCallback(
    async (files: File[], opts: { x?: number; y?: number; targetNodeId?: string; addBlock?: boolean } = {}) => {
      if (!canEdit || files.length === 0) return;
      try {
        const uploaded = await uploadBrowserFiles(files);
        const { assets: freshAssets } = await api.listAssets();
        setAssets(freshAssets);

        if (opts.targetNodeId && currentFlow) {
          const target = currentFlow.nodes.find((n) => n.id === opts.targetNodeId);
          if (target?.kind === 'attachment') {
            persistFlow({
              ...currentFlow,
              nodes: currentFlow.nodes.map((n) =>
                n.id === target.id ? { ...n, attachments: [...(n.attachments ?? []), ...uploaded] } : n
              ),
            });
            showToast(`Added ${uploaded.length} file(s) to ${target.label}.`);
            return;
          }
          if (target?.kind === 'agent') {
            handleAddAttachmentNode(uploaded, target.x - 45, target.y - 185, target.id);
            showToast(`Attached ${uploaded.length} file(s) to ${target.label}.`);
            return;
          }
        }

        if (opts.addBlock !== false && currentFlow) {
          handleAddAttachmentNode(uploaded, opts.x, opts.y);
          showToast(`Created Attachment block with ${uploaded.length} file(s).`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [canEdit, currentFlow, handleAddAttachmentNode, persistFlow, showToast]
  );

  const handleDropOrAddLibraryItem = (item: LibraryItem, x?: number, y?: number) => {
    if (!currentFlow || !canEdit) return;
    if (item.kind === 'attachment') {
      handleAddAttachmentNode([], x, y);
      return;
    }
    const idx = currentFlow.nodes.length + 1;
    // When clicked without canvas drop coordinates, place Prompt cards neatly above the selected/first Agent.
    const nearAgent =
      (x == null || y == null) && item.kind === 'prompt'
        ? currentFlow.nodes.find((n) => n.id === selectedNodeId && n.kind === 'agent') ??
          currentFlow.nodes.find((n) => n.kind === 'agent')
        : undefined;
    const node: FlowNode = {
      id: `n_${Date.now().toString(36)}_${idx}`,
      kind: item.kind,
      shape: item.shape ?? 'circle',
      label: item.label,
      shortCode: item.shortCode,
      glyph: item.glyph,
      x: x ?? (nearAgent ? nearAgent.x - 30 : 420 + (idx % 4) * 90),
      y: y ?? (nearAgent ? nearAgent.y - 175 : 280 + (idx % 3) * 90),
      providerId: item.kind === 'agent' ? providers[0]?.id : undefined,
      systemPrompt: item.systemPrompt,
      fullText: item.fullText ?? '',
      preview: (item.fullText ?? '').slice(0, 68),
      mcpConfig: item.mcpConfig,
      triggerConfig: item.triggerConfig,
    };
    const next = { ...currentFlow, nodes: [...currentFlow.nodes, node] };
    setSelectedNodeId(node.id);
    persistFlow(next);
  };

  const handleConnectNodes = (
    fromId: string,
    toId: string,
    sourceHandle?: string | null,
    targetHandle?: string | null,
    requestedKind?: EdgeKind
  ) => {
    if (!currentFlow || !canEdit) return;
    if (fromId === toId) {
      showToast('A block cannot connect to itself.');
      return;
    }

    const isFeedback =
      requestedKind === 'feedback' ||
      sourceHandle === 'feedback' ||
      targetHandle === 'feedback' ||
      sourceHandle === 'fb_out' ||
      targetHandle === 'fb_in';
    const effectiveKind: EdgeKind = isFeedback ? 'feedback' : 'forward';

    // When dragging the rose Feedback dot from upstream Agent -> downstream Agent, flip cleanly so Feedback flows downstream -> upstream.
    let resolvedFromId = fromId;
    let resolvedToId = toId;
    if (
      isFeedback &&
      hasForwardPath(currentFlow.edges, fromId, toId) &&
      !hasForwardPath(currentFlow.edges, toId, fromId)
    ) {
      resolvedFromId = toId;
      resolvedToId = fromId;
    }

    if (
      currentFlow.edges.some(
        (e) =>
          e.from === resolvedFromId &&
          e.to === resolvedToId &&
          (e.edgeKind ?? 'forward') === effectiveKind
      )
    ) {
      showToast('This connection already exists.');
      return;
    }

    const fromPorts = currentFlow.edges.filter((e) => e.from === resolvedFromId || e.to === resolvedFromId).length;
    const toPorts = currentFlow.edges.filter((e) => e.from === resolvedToId || e.to === resolvedToId).length;
    if (fromPorts >= MAX_NODE_PORTS || toPorts >= MAX_NODE_PORTS) {
      showToast(`Connection limit reached: max ${MAX_NODE_PORTS} connections per block.`);
      return;
    }

    const fromNode = currentFlow.nodes.find((n) => n.id === resolvedFromId);
    const toNode = currentFlow.nodes.find((n) => n.id === resolvedToId);
    if (!fromNode || !toNode) return;

    if (isFeedback) {
      const fbCheck = validateFeedbackConnection(
        currentFlow.nodes,
        currentFlow.edges,
        resolvedFromId,
        resolvedToId
      );
      if (!fbCheck.valid) {
        showToast(fbCheck.reason || 'Invalid Feedback connection.');
        return;
      }
      const edge: FlowEdge = {
        id: `e_${Date.now().toString(36)}`,
        from: resolvedFromId,
        to: resolvedToId,
        fromHandle: 'feedback',
        toHandle: 'feedback',
        label: 'FEEDBACK',
        edgeKind: 'feedback',
        maxFeedbackLoops: 1,
        dashed: true,
        color: '#F43F5E',
      };
      persistFlow({ ...currentFlow, edges: [...currentFlow.edges, edge] });
      showToast(`Added Feedback loop: ${fromNode.label} ↺ ${toNode.label} (min 1x)`);
      return;
    }

    if (hasForwardPath(currentFlow.edges, toId, fromId)) {
      showToast(
        'Use the rose Feedback (↺) dot to send corrections back to an upstream Agent — a forward link already exists.'
      );
      return;
    }

    const pairCheck = isValidEdgePair(fromNode.kind, toNode.kind, 'forward');
    if (!pairCheck.valid) {
      showToast(pairCheck.reason || 'Invalid connection between these blocks.');
      return;
    }

    const isContextOrToolSource =
      fromNode.kind === 'prompt' ||
      fromNode.kind === 'rule' ||
      fromNode.kind === 'skill' ||
      fromNode.kind === 'attachment' ||
      fromNode.kind === 'mcp';
    const isAttachment = isContextOrToolSource || Boolean(sourceHandle?.startsWith('att_'));
    // Multiple upstream Agents / Triggers always feed into the downstream block's 'in' port cleanly as solid wires.
    const resolvedFromHandle = sourceHandle || (isContextOrToolSource ? 'att_out' : 'out');
    const resolvedToHandle = isAttachment ? targetHandle || 'att_4' : 'in';

    const edge: FlowEdge = {
      id: `e_${Date.now().toString(36)}`,
      from: fromId,
      to: toId,
      fromHandle: resolvedFromHandle,
      toHandle: resolvedToHandle,
      label: fromNode.shortCode,
      edgeKind: 'forward',
      dashed: isAttachment,
      color: isAttachment ? '#FBBF24' : '#818CF8',
    };
    persistFlow({ ...currentFlow, edges: [...currentFlow.edges, edge] });
  };

  const handleUpdateEdge = (edgeId: string, patch: Partial<FlowEdge>) => {
    if (!currentFlow || !canEdit) return;
    const normalizedPatch =
      patch.maxFeedbackLoops !== undefined
        ? { ...patch, maxFeedbackLoops: Math.max(1, Math.min(10, patch.maxFeedbackLoops)) }
        : patch;
    persistFlow({
      ...currentFlow,
      edges: currentFlow.edges.map((e) => (e.id === edgeId ? { ...e, ...normalizedPatch } : e)),
    });
  };

  const handleDeleteEdge = (edgeId: string) => {
    if (!currentFlow || !canEdit) return;
    const afterDelete = currentFlow.edges.filter((e) => e.id !== edgeId);
    // Prune any feedback edges whose prerequisite forward path was removed.
    const pruned = afterDelete.filter(
      (e) => e.edgeKind !== 'feedback' || hasForwardPath(afterDelete, e.to, e.from)
    );
    if (pruned.length < afterDelete.length) {
      showToast('Removed dependent Feedback connection because the forward link was removed.');
    }
    persistFlow({ ...currentFlow, edges: pruned });
  };

  const handleDeleteNode = (nodeId: string) => {
    if (!currentFlow || !canEdit) return;
    const afterDelete = currentFlow.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
    const pruned = afterDelete.filter(
      (e) => e.edgeKind !== 'feedback' || hasForwardPath(afterDelete, e.to, e.from)
    );
    persistFlow({
      ...currentFlow,
      nodes: currentFlow.nodes.filter((n) => n.id !== nodeId),
      edges: pruned,
    });
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(null);
    }
  };

  const handleDuplicateNode = (nodeId: string) => {
    if (!currentFlow || !canEdit) return;
    const src = currentFlow.nodes.find((n) => n.id === nodeId);
    if (!src) return;
    // Deep-clone so duplicated MCP/agent configs keep independent per-node tool allowlists.
    const cloned = structuredClone(src);
    const copy: FlowNode = {
      ...cloned,
      id: `n_${Date.now().toString(36)}`,
      label: `${src.label} Copy`,
      x: src.x + 56,
      y: src.y + 56,
    };
    setSelectedNodeId(copy.id);
    persistFlow({ ...currentFlow, nodes: [...currentFlow.nodes, copy] });
  };

  const handleQuickCreateNext = (
    fromNodeId: string,
    kind: 'agent' | 'mcp' | 'skill' | 'prompt' | 'attachment' | 'output'
  ) => {
    if (!currentFlow || !canEdit) return;
    const src = currentFlow.nodes.find((n) => n.id === fromNodeId);
    if (!src) return;
    const fromPorts = currentFlow.edges.filter((e) => e.from === fromNodeId || e.to === fromNodeId).length;
    if (fromPorts >= MAX_NODE_PORTS) {
      showToast(`Connection limit reached: max ${MAX_NODE_PORTS} connections per block.`);
      return;
    }

    const newNodeId = `n_${Date.now().toString(36)}`;
    const isAttachmentKind = kind === 'skill' || kind === 'prompt' || kind === 'attachment';
    const newNode: FlowNode = {
      id: newNodeId,
      kind,
      shape: kind === 'prompt' || kind === 'attachment' ? 'card' : kind === 'skill' ? 'square' : 'circle',
      label:
        kind === 'agent'
          ? 'Agent'
          : kind === 'mcp'
            ? 'MCP Server'
            : kind === 'prompt'
              ? 'Prompt'
              : kind === 'skill'
                ? 'Skill'
                : kind === 'attachment'
                  ? 'Attachment'
                  : 'Output Trigger',
      glyph: kind,
      x: kind === 'prompt' || kind === 'attachment' ? src.x - 35 : isAttachmentKind ? src.x : src.x + 190,
      y: kind === 'prompt' || kind === 'attachment' ? src.y - 175 : isAttachmentKind ? src.y - 125 : src.y,
      providerId: kind === 'agent' ? providers[0]?.id : undefined,
      fullText: kind === 'prompt' ? '' : undefined,
      preview: kind === 'prompt' ? '' : undefined,
      attachments: kind === 'attachment' ? [] : undefined,
      outputTarget: kind === 'output' ? 'log' : undefined,
    };
    const usedAtt = new Set(currentFlow.edges.filter((e) => e.to === fromNodeId).map((e) => e.toHandle));
    const freeAttPort =
      ['att_4', 'att_5', 'att_6', 'att_1', 'att_2', 'att_3'].find((h) => !usedAtt.has(h)) ?? 'att_4';

    const newEdge: FlowEdge = isAttachmentKind
      ? {
          id: `e_${Date.now().toString(36)}`,
          from: newNodeId,
          to: fromNodeId,
          fromHandle: 'att_out',
          toHandle: freeAttPort,
          dashed: true,
          color: '#FBBF24',
        }
      : {
          id: `e_${Date.now().toString(36)}`,
          from: fromNodeId,
          to: newNodeId,
          fromHandle: 'out',
          toHandle: 'in',
          color: '#818CF8',
        };

    // If splicing an Agent/MCP after a node that currently has one forward link into an Output/downstream block,
    // re-wire that single downstream edge cleanly through the new block so sequential execution spins every step.
    let updatedEdges = [...currentFlow.edges];
    const forwardOutgoing = currentFlow.edges.filter(
      (e) => e.from === fromNodeId && e.edgeKind !== 'feedback' && !e.dashed
    );
    if (!isAttachmentKind && (kind === 'agent' || kind === 'mcp') && forwardOutgoing.length === 1) {
      const existingOut = forwardOutgoing[0];
      updatedEdges = updatedEdges.map((e) =>
        e.id === existingOut.id ? { ...e, from: newNodeId, fromHandle: 'out' } : e
      );
    }

    setSelectedNodeId(newNodeId);
    persistFlow({
      ...currentFlow,
      nodes: [...currentFlow.nodes, newNode],
      edges: [...updatedEdges, newEdge],
    });
  };

  const handleTidyLayout = () => {
    if (!currentFlow || !canEdit) return;
    const rankX = (n: FlowNode) =>
      n.kind === 'trigger'
        ? 300
        : n.kind === 'prompt' || n.kind === 'rule' || n.kind === 'skill' || n.kind === 'attachment'
          ? 470
          : n.kind === 'agent'
            ? 560
            : n.kind === 'mcp'
              ? 710
              : 880;
    const laneCount = new Map<number, number>();
    const arranged = currentFlow.nodes.map((n) => {
      const col = rankX(n);
      const row = laneCount.get(col) ?? 0;
      laneCount.set(col, row + 1);
      return { ...n, x: col, y: 240 + row * 125 };
    });
    persistFlow({ ...currentFlow, nodes: arranged });
  };

  const isRunning = activeRun?.status === 'running' || activeRun?.status === 'paused';
  const selectedNode = currentFlow?.nodes.find((n) => n.id === selectedNodeId) ?? null;

  const hasExternalOutputDelivery = Boolean(
    currentFlow?.nodes.some((n) => n.kind === 'output' && n.outputTarget && n.outputTarget !== 'log')
  );
  const completedOutputAssets = activeRun?.status === 'completed' ? activeRun.outputAssets ?? [] : [];
  const showDownloadPrompt =
    view === 'studio' &&
    Boolean(activeRun) &&
    activeRun!.status === 'completed' &&
    completedOutputAssets.length > 0 &&
    !hasExternalOutputDelivery &&
    dismissedDownloadRunId !== activeRun!.id;

  const execBadgeText =
    activeRun?.status === 'running'
      ? 'Running...'
      : activeRun?.status === 'paused'
        ? `Paused (${activeRun.currentStepIndex}/${activeRun.order.length})`
        : activeRun?.status === 'stopped'
          ? 'Stopped'
          : activeRun?.status === 'error'
            ? 'Error'
            : activeRun?.status === 'completed'
              ? `Done · ${activeRun.totalLatencyMs}ms`
              : 'Ready';

  const portLabel = typeof window !== 'undefined' && window.location.port ? `:${window.location.port}` : ':4180';

  if (!authChecked) {
    return (
      <div className={theme === 'light' ? 'light-mode min-h-screen flex items-center justify-center' : 'min-h-screen flex items-center justify-center'}>
        <Loader2 size={24} className="animate-spin text-[var(--kn-accent-soft)]" />
      </div>
    );
  }

  if (!sessionUser) {
    return (
      <div className={theme === 'light' ? 'light-mode min-h-screen' : 'min-h-screen'}>
        <AuthScreen
          theme={theme}
          hasPasswordAccounts={hasPasswordAccounts}
          onToggleTheme={toggleTheme}
          onLogin={async (creds) => {
            const res = await api.login(creds);
            await handleAuthenticated(res.user, res.sessionToken);
          }}
          onSignup={async (payload) => {
            const res = await api.signup(payload);
            await handleAuthenticated(res.user, res.sessionToken);
          }}
        />
      </div>
    );
  }

  return (
    <div className={theme === 'light' ? 'light-mode min-h-screen' : 'min-h-screen'}>
      {toast && (
        <div className="fixed top-16 right-4 z-[60] px-3.5 py-2 rounded-xl panel-surface border border-amber-400/50 text-[12px] text-[var(--kn-text)]">
          {toast}
        </div>
      )}

      {view === 'account' ? (
        <AccountPage
          providers={providers}
          apiKeys={apiKeys}
          users={users}
          activeUser={activeUser}
          sessionUser={sessionUser}
          theme={theme}
          hasCurrentFlow={Boolean(currentFlow || flows[0])}
          onNavigate={handleNavigate}
          onToggleTheme={toggleTheme}
          onSignOut={() => void handleSignOut()}
          onSetTheme={async (next) => {
            setTheme(next);
            await api.savePreferences({ theme: next });
          }}
          onSaveProvider={async (p) => {
            await api.upsertProvider(p);
            await refreshSettings();
          }}
          onGetProviderDetail={async (id) => {
            const res = await api.getProviderDetail(id);
            return res.provider;
          }}
          onTestProvider={async (id) => {
            const res = await api.testProvider(id);
            return `Connected (${res.model}): ${res.reply}`;
          }}
          onTestDraftProvider={async (p) => {
            const res = await api.testDraftProvider(p);
            return `Connected (${res.model}): ${res.reply}`;
          }}
          onFetchProviderModels={async (p) => {
            const res = await api.listProviderModels(p);
            return res.models;
          }}
          onDeleteProvider={async (id) => {
            await api.deleteProvider(id);
            await refreshSettings();
          }}
          onCreateApiKey={async (name) => {
            const res = await api.createApiKey(name);
            await refreshSettings();
            return res.plaintextKey;
          }}
          onDeleteApiKey={async (id) => {
            await api.deleteApiKey(id);
            await refreshSettings();
          }}
          onCreateUser={async (u) => {
            await api.createUser(u);
            await refreshSettings();
          }}
          onChangeUserRole={async (id, role) => {
            await api.updateUserRole(id, role);
            await refreshSettings();
          }}
          onUpdateUserPassword={async (id, password) => {
            await api.updateUserPassword(id, password);
            await refreshSettings();
          }}
          onChangeOwnPassword={async (currentPassword, newPassword) => {
            await api.changeOwnPassword({ currentPassword, newPassword });
          }}
          onDeleteUser={async (id) => {
            await api.deleteUser(id);
            await refreshSettings();
          }}
          onSwitchActiveUser={async (id) => {
            await api.savePreferences({ activeUserId: id });
            await refreshSettings();
          }}
        />
      ) : view === 'library' ? (
        <LibraryPage
          items={libraryItems}
          activeUser={activeUser}
          theme={theme}
          hasCurrentFlow={Boolean(currentFlow || flows[0])}
          onNavigate={handleNavigate}
          onToggleTheme={toggleTheme}
          onSignOut={() => void handleSignOut()}
          onCreateLibraryItem={async (item) => {
            await api.createLibraryItem(item);
            await refreshStudioCatalog();
          }}
          onDeleteLibraryItem={async (id) => {
            await api.deleteLibraryItem(id);
            await refreshStudioCatalog();
          }}
        />
      ) : view === 'connections' ? (
        <ConnectionsPage
          activeUser={activeUser}
          theme={theme}
          hasCurrentFlow={Boolean(currentFlow || flows[0])}
          onToggleTheme={toggleTheme}
          onSignOut={() => void handleSignOut()}
          onNavigate={handleNavigate}
          onLibraryChanged={refreshStudioCatalog}
        />
      ) : view === 'overview' || !currentFlow ? (
        <FlowsOverview
          flows={flows}
          activeUser={activeUser}
          theme={theme}
          hasCurrentFlow={Boolean(currentFlow || flows[0])}
          onToggleTheme={toggleTheme}
          onSignOut={() => void handleSignOut()}
          onNavigate={handleNavigate}
          onOpenFlow={(id, tab) => openFlowInStudio(id, tab)}
          onCreateFlow={() => setShowNewFlow(true)}
          onOpenImport={() => setShowImport(true)}
          onDeleteFlow={async (id) => {
            await api.deleteFlow(id);
            if (currentFlow?.id === id) setCurrentFlow(null);
            await refreshOverview();
          }}
        />
      ) : (
        <div className="min-h-screen relative overflow-hidden">
          {!isMaximized && (
            <header className="fixed top-0 left-0 right-0 z-30 gloss-header">
              <div className="h-12 px-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => handleNavigate('overview')}
                    className="flex items-center gap-2 shrink-0"
                  >
                    <BrandLogo />
                    <span className="text-[15px] font-semibold tracking-[-0.02em] text-[var(--kn-text)]">
                      Kinatik
                    </span>
                  </button>

                  <span className="text-[var(--kn-outline-strong)] select-none">/</span>

                  <nav aria-label="Primary" className="hidden md:flex items-center gap-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => handleNavigate('overview')}
                      className="px-2 py-1 rounded-md text-[12px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.05] transition-colors"
                    >
                      Flows
                    </button>
                    <span className="px-2 py-1 rounded-md text-[12px] font-medium bg-white/[0.08] text-[var(--kn-text)] border border-[var(--kn-outline-variant)] truncate max-w-[180px]">
                      {currentFlow.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleNavigate('library')}
                      className="px-2 py-1 rounded-md text-[12px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.05] transition-colors"
                    >
                      Library
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNavigate('connections')}
                      className="px-2 py-1 rounded-md text-[12px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.05] transition-colors"
                    >
                      Connections
                    </button>
                  </nav>

                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      persistFlow({
                        ...currentFlow,
                        status: currentFlow.status === 'published' ? 'draft' : 'published',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[11px] font-medium whitespace-nowrap"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        currentFlow.status === 'published' ? 'bg-[var(--kn-success)]' : 'bg-[var(--kn-warning)]'
                      }`}
                    />
                    <span
                      className={
                        currentFlow.status === 'published' ? 'text-[var(--kn-success)]' : 'text-[var(--kn-warning)]'
                      }
                    >
                      {currentFlow.status === 'published' ? 'Published' : 'Draft'}
                    </span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setShowImport(true)}
                    className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[var(--kn-text-muted)] text-[12px] font-medium hover:text-[var(--kn-text)] hover:bg-white/[0.05] disabled:opacity-40"
                  >
                    <Upload size={13} />
                    <span>Import</span>
                  </button>

                  <button
                    type="button"
                    disabled={exportingFlow}
                    onClick={async () => {
                      setExportingFlow(true);
                      try {
                        const data = await api.exportFlow(currentFlow.id);
                        setExportJson(JSON.stringify(data, null, 2));
                      } finally {
                        setExportingFlow(false);
                      }
                    }}
                    className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[var(--kn-text-muted)] text-[12px] font-medium hover:text-[var(--kn-text)] hover:bg-white/[0.05] disabled:opacity-45"
                  >
                    {exportingFlow ? <Loader2 size={13} className="animate-spin" /> : <Share2 size={13} />}
                    <span>{exportingFlow ? 'Exporting...' : 'Export'}</span>
                  </button>

                  <div className="h-4 w-px bg-[var(--kn-outline-variant)] mx-1 hidden sm:block" />

                  <button
                    type="button"
                    disabled={startingRun || activeRun?.status === 'running'}
                    onClick={handleStepNext}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--kn-surface-lowest)] text-[var(--kn-text)] border border-[var(--kn-outline-variant)] text-[12px] font-medium hover:border-[var(--kn-accent-soft)] disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <SkipForward size={13} />
                    <span>{activeRun?.status === 'paused' ? 'Step Next' : 'Step'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isRunning || startingRun}
                    onClick={handleRunOneShot}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg gloss-cta text-[12px] font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Play size={12} fill="currentColor" />
                    <span>{isRunning || startingRun ? 'Running...' : 'Run One-Shot'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={!isRunning || stoppingRun}
                    onClick={handleStopRun}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--kn-error-container)] text-[var(--kn-on-error-container)] text-[12px] font-medium ${
                      isRunning ? 'opacity-100' : 'opacity-40 cursor-not-allowed'
                    }`}
                  >
                    {stoppingRun ? <Loader2 size={12} className="animate-spin" /> : <Square size={12} fill="currentColor" />}
                    <span>{stoppingRun ? 'Stopping...' : 'Stop'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleTheme}
                    aria-label="Toggle theme"
                    className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)] border border-[var(--kn-outline-variant)] hover:text-[var(--kn-text)]"
                  >
                    {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleNavigate('account')}
                    aria-label="Account Page"
                    title="Account, Providers & Roles"
                    className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)] border border-[var(--kn-outline-variant)] hover:text-[var(--kn-text)]"
                  >
                    <SlidersHorizontal size={14} />
                  </button>
                </div>
              </div>

              <div className="h-9 px-4 border-t border-[var(--kn-outline-variant)] flex items-center justify-between">
                <div className="flex items-center gap-4 h-full">
                  <button
                    type="button"
                    onClick={() => setStudioTab('editor')}
                    className={`h-full inline-flex items-center border-b-2 text-[11px] font-medium transition-colors ${
                      studioTab === 'editor'
                        ? 'border-[#818CF8] text-[var(--kn-text)]'
                        : 'border-transparent text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                    }`}
                  >
                    Editor
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStudioTab('analytics');
                      setIsMaximized(false);
                    }}
                    className={`h-full inline-flex items-center gap-1.5 border-b-2 text-[11px] font-medium transition-colors ${
                      studioTab === 'analytics'
                        ? 'border-[#818CF8] text-[var(--kn-text)]'
                        : 'border-transparent text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                    }`}
                  >
                    <BarChart3 size={11} />
                    <span>Analytics</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStudioTab('editor');
                      setLogsOpen((l) => (studioTab === 'analytics' ? true : !l));
                    }}
                    className={`h-full inline-flex items-center gap-1.5 border-b-2 text-[11px] font-medium transition-colors ${
                      studioTab === 'editor' && logsOpen
                        ? 'border-[#30D158] text-[var(--kn-text)]'
                        : 'border-transparent text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                    }`}
                  >
                    <Terminal size={11} />
                    <span>Logs</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setView('overview');
                      void refreshOverview();
                    }}
                    className="h-full inline-flex items-center border-b-2 border-transparent text-[11px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                  >
                    All Flows
                  </button>
                </div>

                <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--kn-text-muted)]">
                  {studioTab === 'editor' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setDrawerOpen((o) => !o)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] transition-colors ${
                          drawerOpen
                            ? 'bg-white/[0.08] border-[var(--kn-outline-strong)] text-[var(--kn-text)]'
                            : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                        }`}
                      >
                        <PanelLeft size={12} />
                        <span>Blocks</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setInspectorOpen((o) => !o)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] transition-colors ${
                          inspectorOpen
                            ? 'bg-white/[0.08] border-[var(--kn-outline-strong)] text-[var(--kn-text)]'
                            : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                        }`}
                      >
                        <PanelRight size={12} />
                        <span>Inspector</span>
                      </button>
                      <span className="hidden sm:inline opacity-30">|</span>
                    </>
                  )}
                  <span className="inline-flex items-center gap-1.5 text-[var(--kn-text)]">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        activeRun?.status === 'error'
                          ? 'bg-[var(--kn-error)]'
                          : isRunning
                            ? 'bg-[var(--kn-warning)] animate-pulse'
                            : 'bg-[var(--kn-success)]'
                      }`}
                    />
                    <span>{execBadgeText}</span>
                  </span>
                  <span className="hidden md:inline">{portLabel}</span>
                </div>
              </div>
            </header>
          )}

          {studioTab === 'analytics' ? (
            <div className="min-h-screen w-full pt-[84px] flex flex-col">
              <FlowAnalytics
                flowId={currentFlow.id}
                latestRun={activeRun}
                canEdit={canEdit}
                onOpenEditor={() => setStudioTab('editor')}
                onRunOneShot={() => void handleRunOneShot()}
              />
            </div>
          ) : (
            <>
              {!isMaximized && (
                <SidebarRail
                  items={libraryItems}
                  assets={assets}
                  drawerOpen={drawerOpen}
                  canEdit={canEdit}
                  onSelectOpenDrawer={(open) => setDrawerOpen(open)}
                  onAddBlockToCanvas={(item) => handleDropOrAddLibraryItem(item)}
                  onAddAttachmentToCanvas={(files) => handleAddAttachmentNode(files ?? [])}
                  onUploadAssets={(files, addBlock) => handleUploadFiles(files, { addBlock })}
                  onAddOutputToCanvas={() => {
                    const id = `out_${Date.now().toString(36)}`;
                    const node: FlowNode = {
                      id,
                      kind: 'output',
                      shape: 'circle',
                      label: 'Output Trigger',
                      glyph: 'output',
                      x: 860,
                      y: 410,
                      outputTarget: 'log',
                    };
                    setSelectedNodeId(id);
                    persistFlow({ ...currentFlow, nodes: [...currentFlow.nodes, node] });
                  }}
                  onOpenManagePage={(page) => handleNavigate(page)}
                />
              )}

              <WorkflowCanvas
                flowId={currentFlow.id}
                flowName={currentFlow.name}
                flowCategory={currentFlow.category}
                flowDescription={currentFlow.description}
                nodes={currentFlow.nodes}
                edges={currentFlow.edges}
                selectedNodeId={selectedNodeId}
                activeRun={activeRun}
                canEdit={canEdit}
                dryRun={dryRun}
                theme={theme}
                drawerOpen={drawerOpen}
                inspectorOpen={inspectorOpen}
                logsOpen={logsOpen}
                isMaximized={isMaximized}
                onToggleMaximize={() => setIsMaximized((m) => !m)}
                onToggleLogs={() => setLogsOpen((l) => !l)}
                onToggleDryRun={() => setDryRun((d) => !d)}
                onSelectNode={(id, openInsp) => {
                  setSelectedNodeId(id);
                  if (openInsp) setInspectorOpen(true);
                }}
                onMoveNode={(id, x, y) => {
                  persistFlow({
                    ...currentFlow,
                    nodes: currentFlow.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)),
                  });
                }}
                onDeleteNode={handleDeleteNode}
                onDuplicateNode={handleDuplicateNode}
                onQuickCreateNext={handleQuickCreateNext}
                onRunFromBlock={handleRunFromBlock}
                onUpdateNodeText={(nodeId, text) =>
                  persistFlow({
                    ...currentFlow,
                    nodes: currentFlow.nodes.map((n) =>
                      n.id === nodeId ? { ...n, fullText: text, preview: text.slice(0, 68) } : n
                    ),
                  })
                }
                onDropLibraryItem={(item, x, y) => handleDropOrAddLibraryItem(item, x, y)}
                onDropAssetItem={(asset, x, y) => handleAddAttachmentNode([asset], x, y)}
                onDropFilesOnCanvas={(files, x, y) => void handleUploadFiles(files, { x, y, addBlock: true })}
                onDropFilesOnNode={(nodeId, files) => void handleUploadFiles(files, { targetNodeId: nodeId })}
                onConnectNodes={handleConnectNodes}
                onUpdateEdge={handleUpdateEdge}
                onDeleteEdge={handleDeleteEdge}
                onTidyLayout={handleTidyLayout}
                onExecuteOneShot={handleRunOneShot}
                onQuickAddAgent={() => {
                  const agentItem = libraryItems.find((i) => i.category === 'agents');
                  if (agentItem) handleDropOrAddLibraryItem(agentItem);
                }}
              />

              {!isMaximized && logsOpen && (
                <LogsTerminal
                  activeRun={activeRun}
                  drawerOpen={drawerOpen}
                  inspectorOpen={inspectorOpen}
                  onClose={() => setLogsOpen(false)}
                  onClear={() => setActiveRun(null)}
                />
              )}

              {!isMaximized && inspectorOpen && (
                <InspectorDrawer
                  node={selectedNode}
                  allNodes={currentFlow.nodes}
                  edges={currentFlow.edges}
                  providers={providers}
                  libraryItems={libraryItems}
                  mcpConnections={mcpConnections}
                  appIntegrations={appIntegrations}
                  waStatus={waStatus}
                  activeRun={activeRun}
                  canEdit={canEdit}
                  activeTab={inspectorTab}
                  onTabChange={setInspectorTab}
                  testingMcpNodeId={testingMcpNodeId}
                  onClose={() => setInspectorOpen(false)}
                  onUpdateNode={(nodeId, patch) => {
                    persistFlow({
                      ...currentFlow,
                      nodes: currentFlow.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
                    });
                  }}
                  onUpdateEdge={handleUpdateEdge}
                  onDeleteEdge={handleDeleteEdge}
                  onSaveTriggerRules={async (targetNode) => {
                    const check = validateTriggerRules(targetNode.triggerConfig);
                    if (!check.valid) {
                      return {
                        ok: false,
                        message: check.errors[0] || 'Fix invalid trigger rule settings.',
                        warnings: check.warnings,
                      };
                    }
                    await flushAndSaveFlow(currentFlow);
                    void refreshOverview();

                    const warnings = [...check.warnings];
                    const tType = targetNode.triggerConfig?.type;
                    if (tType === 'email' || tType === 'slack' || tType === 'teams') {
                      try {
                        const appsRes = await api.getAppIntegrations();
                        if (tType === 'email') {
                          const emailRow = appsRes.integrations.find((x) => x.kind === 'email');
                          const mailbox =
                            appsRes.listeners?.emailConnectedMailbox || emailRow?.config.imapUser || emailRow?.config.user;
                          const activeEmailRuleCount = (targetNode.triggerConfig?.emailRules ?? []).filter(
                            (r) => r.value.trim().length > 0
                          ).length;
                          if (!appsRes.listeners?.emailImapActive || emailRow?.status !== 'connected') {
                            warnings.push(
                              `Rules saved, but Email IMAP listener is not active (${emailRow?.lastError || 'connect Email in Connections first'}).`
                            );
                          } else {
                            return {
                              ok: true,
                              message: `Saved & confirmed! Polling INBOX of ${mailbox || 'connected email'} (${activeEmailRuleCount} active rule${activeEmailRuleCount === 1 ? '' : 's'}, Match ${(targetNode.triggerConfig?.emailRuleMatch ?? 'all').toUpperCase()}).`,
                              warnings,
                            };
                          }
                        } else if (tType === 'slack') {
                          const slackRow = appsRes.integrations.find((x) => x.kind === 'slack');
                          if (appsRes.listeners?.slackSocket !== 'connected' || slackRow?.status !== 'connected') {
                            warnings.push(
                              `Rules saved, but Slack listener needs verification (${slackRow?.lastError || appsRes.listeners?.slackSocket || 'check Connections -> Slack'}).`
                            );
                          }
                        } else if (tType === 'teams') {
                          const teamsRow = appsRes.integrations.find((x) => x.kind === 'teams');
                          if (teamsRow?.status !== 'connected') {
                            warnings.push('Rules saved, but Teams webhook is not verified in Connections.');
                          }
                        }
                      } catch {
                        // Save still succeeded even if status probe failed.
                      }
                    } else if (tType === 'whatsapp') {
                      if (waStatus?.status !== 'connected') {
                        warnings.push('Rules saved, but WhatsApp is not paired in Connections yet.');
                      }
                    }

                    const ruleCount =
                      tType === 'email'
                        ? (targetNode.triggerConfig?.emailRules ?? []).length
                        : (targetNode.triggerConfig?.messageMatchMode ?? 'contains') === 'any'
                          ? 0
                          : 1;
                    return {
                      ok: true,
                      message: `Saved & validated ${ruleCount} ${tType ?? 'trigger'} rule${ruleCount === 1 ? '' : 's'} at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}.`,
                      warnings,
                    };
                  }}
                  onDeleteNode={handleDeleteNode}
                  onRunFromBlock={handleRunFromBlock}
                  onTestMcp={async (node) => {
                    setTestingMcpNodeId(node.id);
                    try {
                      const res = await api.testMcp(node.mcpConfig);
                      const discovered = res.toolsDiscovered ?? [];
                      persistFlow({
                        ...currentFlow,
                        nodes: currentFlow.nodes.map((n) =>
                          n.id === node.id
                            ? {
                                ...n,
                                mcpConfig: {
                                  ...(n.mcpConfig ?? { transport: 'stdio' }),
                                  discoveredTools: discovered,
                                },
                              }
                            : n
                        ),
                      });
                      if (discovered.length > 0) {
                        setInspectorTab('tools');
                      }
                      showToast(res.output);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : String(err));
                    } finally {
                      setTestingMcpNodeId((curr) => (curr === node.id ? null : curr));
                    }
                  }}
                  onOpenApiTester={async (node) => {
                    await api.saveFlow(currentFlow);
                    setTriggerTesterNode(node);
                  }}
                  onOpenConnections={() => {
                    setInspectorOpen(false);
                    setView('connections');
                  }}
                  onOpenModels={() => {
                    setInspectorOpen(false);
                    setView('account');
                  }}
                />
              )}
            </>
          )}
        </div>
      )}

      {exportJson !== null && currentFlow && (
        <ExportModal
          flowName={currentFlow.name}
          exportJson={exportJson}
          onClose={() => setExportJson(null)}
        />
      )}

      {showImport && (
        <ImportModal
          onImport={async (rawText) => {
            const parsed = JSON.parse(rawText) as unknown;
            const { flow } = await api.importFlow(parsed);
            await refreshOverview();
            setCurrentFlow(flow);
            setSelectedNodeId(null);
            setDrawerOpen(false);
            setInspectorOpen(false);
            setView('studio');
          }}
          onClose={() => setShowImport(false)}
        />
      )}

      {showNewFlow && (
        <NewFlowModal
          onCreate={async (input) => {
            const { flow } = await api.createFlow({
              ...input,
              status: 'draft',
              nodes: [
                {
                  id: 'trig_1',
                  kind: 'trigger',
                  shape: 'circle',
                  label: 'Input Trigger',
                  glyph: 'api',
                  x: 320,
                  y: 340,
                  triggerConfig: { type: 'api', hookSlug: `hook-${Date.now().toString(36)}`, enabled: true },
                },
                {
                  id: 'ag_1',
                  kind: 'agent',
                  shape: 'circle',
                  label: 'Primary Agent',
                  glyph: 'agent',
                  x: 540,
                  y: 340,
                  providerId: providers[0]?.id,
                  systemPrompt: 'Process the incoming request clearly and concisely.',
                },
                {
                  id: 'out_1',
                  kind: 'output',
                  shape: 'circle',
                  label: 'Output Trigger',
                  glyph: 'output',
                  x: 760,
                  y: 340,
                  outputTarget: 'log',
                },
              ],
              edges: [
                { id: 'e_init_1', from: 'trig_1', to: 'ag_1', color: '#38BDF8' },
                { id: 'e_init_2', from: 'ag_1', to: 'out_1', color: '#60A5FA' },
              ],
            });
            await refreshOverview();
            setCurrentFlow(flow);
            setSelectedNodeId(null);
            setDrawerOpen(false);
            setInspectorOpen(false);
            setView('studio');
          }}
          onClose={() => setShowNewFlow(false)}
        />
      )}

      {triggerTesterNode && (
        <ApiWebhookModal
          node={triggerTesterNode}
          dryRun={dryRun}
          onRunApi={async (slug, payloadJson, key) => {
            const { run } = await api.triggerLocalHook(slug, JSON.parse(payloadJson), dryRun, key);
            setActiveRun(run);
            return JSON.stringify(run, null, 2);
          }}
          onClose={() => setTriggerTesterNode(null)}
        />
      )}

      {showDownloadPrompt && activeRun && (
        <div className="fixed bottom-5 right-5 z-[65] w-[360px] max-w-[92vw] rounded-2xl panel-surface border border-[var(--kn-accent-soft)]/50 p-4 shadow-2xl">
          <div className="flex items-start justify-between gap-2 mb-2.5">
            <div>
              <div className="text-[12.5px] font-semibold text-[var(--kn-text)]">Output Assets Ready</div>
              <div className="text-[11px] text-[var(--kn-text-muted)]">
                No external delivery channel was selected — download your generated file(s) below.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDismissedDownloadRunId(activeRun.id)}
              className="p-1 rounded-lg hover:bg-[var(--kn-surface-container)] text-[var(--kn-text-muted)]"
              aria-label="Dismiss download prompt"
            >
              <X size={14} />
            </button>
          </div>
          <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
            {completedOutputAssets.map((asset) => (
              <div
                key={asset.id}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileText size={13} className="text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-medium text-[var(--kn-text)] truncate">{asset.name}</div>
                    <div className="text-[10px] font-mono uppercase text-[var(--kn-text-muted)]">
                      {asset.kind} · {Math.max(1, Math.round(asset.sizeBytes / 1024))} KB
                    </div>
                  </div>
                </div>
                <a
                  href={api.getAssetDownloadUrl(asset.id)}
                  download={asset.name}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg gloss-cta text-[11px] font-medium shrink-0"
                >
                  <Download size={12} />
                  <span>Download</span>
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
export default App;
