import {
  Background,
  BackgroundVariant,
  Connection,
  ConnectionMode,
  MiniMap,
  OnEdgesChange,
  OnNodeDrag,
  OnNodesChange,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
} from '@xyflow/react';
import {
  LayoutGrid,
  Link2,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  Paperclip,
  Play,
  Plus,
  RotateCcw,
  Scan,
  Terminal,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EdgeKind,
  ExecutionRun,
  FlowAsset,
  FlowEdge,
  FlowNode,
  hasForwardPath,
  isValidEdgePair,
  LibraryItem,
  MAX_NODE_PORTS,
  normalizeHandleConnection,
} from '../../shared/types';
import { KinatikEdge, KinatikReactFlowEdge } from './flow/KinatikEdge';
import { KinatikNode, KinatikReactFlowNode } from './flow/KinatikNode';

interface WorkflowCanvasProps {
  flowId: string;
  flowName: string;
  flowCategory: string;
  flowDescription: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  selectedNodeId: string | null;
  activeRun: ExecutionRun | null;
  canEdit: boolean;
  dryRun: boolean;
  theme: 'dark' | 'light';
  drawerOpen: boolean;
  inspectorOpen: boolean;
  logsOpen: boolean;
  isMaximized: boolean;
  onToggleMaximize: () => void;
  onToggleLogs: () => void;
  onToggleDryRun: () => void;
  onSelectNode: (id: string | null, openInspector?: boolean) => void;
  onMoveNode: (id: string, x: number, y: number) => void;
  onDeleteNode: (id: string) => void;
  onDuplicateNode: (id: string) => void;
  onQuickCreateNext: (fromNodeId: string, kind: 'agent' | 'mcp' | 'skill' | 'prompt' | 'attachment' | 'output') => void;
  onRunFromBlock: (id: string) => void;
  onUpdateNodeText: (id: string, text: string) => void;
  onDropLibraryItem: (item: LibraryItem, x: number, y: number) => void;
  onDropAssetItem: (asset: FlowAsset, x: number, y: number) => void;
  onDropFilesOnCanvas: (files: File[], x: number, y: number) => void;
  onDropFilesOnNode: (nodeId: string, files: File[]) => void;
  onConnectNodes: (
    fromId: string,
    toId: string,
    sourceHandle?: string | null,
    targetHandle?: string | null,
    edgeKind?: EdgeKind
  ) => void;
  onUpdateEdge?: (edgeId: string, patch: Partial<FlowEdge>) => void;
  onDeleteEdge: (edgeId: string) => void;
  onTidyLayout: () => void;
  onExecuteOneShot: () => void;
  onQuickAddAgent: () => void;
}

const nodeTypes = { kinatik: KinatikNode };
const edgeTypes = { kinatik: KinatikEdge };

function CanvasInner(props: WorkflowCanvasProps) {
  const {
    flowId,
    flowName,
    flowCategory,
    flowDescription,
    nodes,
    edges,
    selectedNodeId,
    activeRun,
    canEdit,
    dryRun,
    theme,
    drawerOpen,
    inspectorOpen,
    logsOpen,
    isMaximized,
    onToggleMaximize,
    onToggleLogs,
    onToggleDryRun,
    onSelectNode,
    onMoveNode,
    onDeleteNode,
    onDuplicateNode,
    onQuickCreateNext,
    onRunFromBlock,
    onUpdateNodeText,
    onDropLibraryItem,
    onDropAssetItem,
    onDropFilesOnCanvas,
    onDropFilesOnNode,
    onConnectNodes,
    onUpdateEdge,
    onDeleteEdge,
    onTidyLayout,
    onExecuteOneShot,
    onQuickAddAgent,
  } = props;

  const { screenToFlowPosition, zoomIn, zoomOut, zoomTo, fitView } = useReactFlow();
  const { zoom } = useViewport();
  const [clickConnect, setClickConnect] = useState<{ fromId: string; edgeKind: EdgeKind } | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [fileDragActive, setFileDragActive] = useState(false);
  const dragDepthRef = useRef(0);

  const isRunning = activeRun?.status === 'running' || activeRun?.status === 'paused';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setClickConnect(null);
        if (isMaximized) onToggleMaximize();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMaximized, onToggleMaximize]);

  const portCountMap = useMemo(() => {
    const countsByNodeId = new Map<string, number>();
    for (const edge of edges) {
      countsByNodeId.set(edge.from, (countsByNodeId.get(edge.from) ?? 0) + 1);
      countsByNodeId.set(edge.to, (countsByNodeId.get(edge.to) ?? 0) + 1);
    }
    return countsByNodeId;
  }, [edges]);

  const connectedHandlesMap = useMemo(() => {
    const handlesByNodeId = new Map<string, string[]>();
    for (const edge of edges) {
      const isFeedback = edge.edgeKind === 'feedback' || edge.fromHandle === 'fb_out' || edge.toHandle === 'fb_in';
      const fromHandles = handlesByNodeId.get(edge.from) ?? [];
      fromHandles.push(isFeedback ? 'feedback' : edge.fromHandle || (edge.dashed ? 'att_out' : 'out'));
      handlesByNodeId.set(edge.from, fromHandles);

      const toHandles = handlesByNodeId.get(edge.to) ?? [];
      toHandles.push(isFeedback ? 'feedback' : edge.toHandle || (edge.dashed ? 'att_4' : 'in'));
      handlesByNodeId.set(edge.to, toHandles);
    }
    return handlesByNodeId;
  }, [edges]);

  const stepStatusMap = useMemo(() => {
    const statusByNodeId = new Map<string, { status: string; latencyMs: number }>();
    if (activeRun) {
      for (const step of activeRun.steps) {
        statusByNodeId.set(step.nodeId, { status: step.status, latencyMs: step.latencyMs });
      }
    }
    return statusByNodeId;
  }, [activeRun]);

  const feedbackEligibleNodeIds = useMemo(() => {
    const eligibleIds = new Set<string>();
    const agentNodes = nodes.filter((node) => node.kind === 'agent');
    for (const sourceAgent of agentNodes) {
      if ((portCountMap.get(sourceAgent.id) ?? 0) >= MAX_NODE_PORTS) continue;
      const hasEligibleUpstream = agentNodes.some(
        (upstreamAgent) =>
          upstreamAgent.id !== sourceAgent.id &&
          (portCountMap.get(upstreamAgent.id) ?? 0) < MAX_NODE_PORTS &&
          hasForwardPath(edges, upstreamAgent.id, sourceAgent.id) &&
          !edges.some((edge) => edge.edgeKind === 'feedback' && edge.from === sourceAgent.id && edge.to === upstreamAgent.id)
      );
      if (hasEligibleUpstream) eligibleIds.add(sourceAgent.id);
    }
    return eligibleIds;
  }, [nodes, edges, portCountMap]);

  // Keep internal React Flow node state (including `measured` dimensions & `dragging`) intact
  // using changes.applyTo(prev), while syncing external changes from props.nodes cleanly.
  const [rfNodes, setRfNodes] = useState<KinatikReactFlowNode[]>([]);
  const lastFlowIdRef = useRef<string>(flowId);

  const buildNodeData = useCallback(
    (node: FlowNode) => {
      const step = stepStatusMap.get(node.id);
      return {
        flowNode: node,
        portsUsed: portCountMap.get(node.id) ?? 0,
        connectedHandles: connectedHandlesMap.get(node.id) ?? [],
        stepStatus: step?.status,
        latencyMs: step?.latencyMs,
        canEdit,
        isConnectSource: clickConnect?.fromId === node.id,
        isFeedbackSource: clickConnect?.fromId === node.id && clickConnect.edgeKind === 'feedback',
        canStartFeedback: feedbackEligibleNodeIds.has(node.id),
        onQuickCreateNext,
        onStartClickConnect: (nodeId: string, edgeKind: EdgeKind = 'forward') =>
          setClickConnect((curr) =>
            curr && curr.fromId === nodeId && curr.edgeKind === edgeKind ? null : { fromId: nodeId, edgeKind }
          ),
        onRunFromBlock,
        onOpenInspector: (nodeId: string) => onSelectNode(nodeId, true),
        onUpdateNodeText,
        onDropFilesOnNode,
        onDuplicateNode,
        onDeleteNode,
      };
    },
    [
      portCountMap,
      connectedHandlesMap,
      stepStatusMap,
      canEdit,
      clickConnect,
      feedbackEligibleNodeIds,
      onQuickCreateNext,
      onRunFromBlock,
      onUpdateNodeText,
      onDropFilesOnNode,
      onSelectNode,
      onDuplicateNode,
      onDeleteNode,
    ]
  );

  useEffect(() => {
    const switchedFlow = lastFlowIdRef.current !== flowId;
    lastFlowIdRef.current = flowId;

    setRfNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]));
      return nodes.map((node) => {
        const existing = switchedFlow ? undefined : prevById.get(node.id);
        // Preserve React Flow's live dragging position & measured dimensions so dragging never snaps back.
        const position = existing?.dragging ? existing.position : { x: node.x, y: node.y };
        return {
          ...(existing ?? {}),
          id: node.id,
          type: 'kinatik' as const,
          position,
          selected: node.id === selectedNodeId,
          draggable: canEdit,
          data: buildNodeData(node),
        };
      });
    });
  }, [flowId, nodes, selectedNodeId, canEdit, buildNodeData]);

  const rfEdges: KinatikReactFlowEdge[] = useMemo(
    () =>
      edges.map((edge) => {
        const srcStep = stepStatusMap.get(edge.from);
        const dstStep = stepStatusMap.get(edge.to);
        const srcNode = nodes.find((n) => n.id === edge.from);
        const isFeedback = edge.edgeKind === 'feedback';
        const defaultSrcHandle =
          isFeedback
            ? 'feedback'
            : srcNode?.kind === 'prompt' ||
                srcNode?.kind === 'rule' ||
                srcNode?.kind === 'skill' ||
                srcNode?.kind === 'attachment'
              ? 'att_out'
              : edge.dashed
                ? 'att_1'
                : 'out';
        const defaultDstHandle = isFeedback ? 'feedback' : edge.dashed ? 'att_4' : 'in';

        const edgeRunning =
          isRunning &&
          (srcStep?.status === 'running' ||
            dstStep?.status === 'running' ||
            (!isFeedback && srcStep?.status === 'completed' && dstStep?.status === 'pending'));
        return {
          id: edge.id,
          source: edge.from,
          target: edge.to,
          sourceHandle: isFeedback ? 'feedback' : edge.fromHandle || defaultSrcHandle,
          targetHandle: isFeedback ? 'feedback' : edge.toHandle || defaultDstHandle,
          type: 'kinatik',
          selected: edge.id === selectedEdgeId,
          data: {
            label: isFeedback ? 'FEEDBACK' : edge.label,
            color: edge.color,
            dashed: edge.dashed,
            edgeKind: edge.edgeKind,
            maxFeedbackLoops: Math.max(1, edge.maxFeedbackLoops ?? 1),
            isRunning: edgeRunning,
            canEdit,
            onUpdateMaxLoops: onUpdateEdge
              ? (edgeId: string, nextMax: number) => onUpdateEdge(edgeId, { maxFeedbackLoops: nextMax })
              : undefined,
            onDeleteEdge,
          },
        };
      }),
    [edges, nodes, selectedEdgeId, isRunning, stepStatusMap, canEdit, onUpdateEdge, onDeleteEdge]
  );

  const handleNodesChange: OnNodesChange<KinatikReactFlowNode> = useCallback(
    (changes) => {
      setRfNodes((prev) => changes.applyTo(prev));

      for (const ch of changes) {
        if (ch.type === 'select' && ch.selected) {
          setSelectedEdgeId(null);
          onSelectNode(ch.id, false);
        } else if (ch.type === 'remove' && canEdit) {
          onDeleteNode(ch.id);
        }
      }
    },
    [canEdit, onDeleteNode, onSelectNode]
  );

  const handleNodeDragStop: OnNodeDrag<KinatikReactFlowNode> = useCallback(
    (_event, node) => {
      if (!canEdit) return;
      onMoveNode(node.id, Math.round(node.position.x), Math.round(node.position.y));
    },
    [canEdit, onMoveNode]
  );

  const handleEdgesChange: OnEdgesChange<KinatikReactFlowEdge> = useCallback(
    (changes) => {
      for (const ch of changes) {
        if (ch.type === 'select') {
          setSelectedEdgeId(ch.selected ? ch.id : null);
        } else if (ch.type === 'remove' && canEdit) {
          onDeleteEdge(ch.id);
        }
      }
    },
    [canEdit, onDeleteEdge]
  );

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      const norm = normalizeHandleConnection({
        source: conn.source,
        target: conn.target,
        sourceHandle: conn.sourceHandle,
        targetHandle: conn.targetHandle,
      });
      onConnectNodes(norm.source, norm.target, norm.sourceHandle, norm.targetHandle);
    },
    [onConnectNodes]
  );

  const isValidConnection = useCallback(
    (conn: Connection | KinatikReactFlowEdge) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return false;
      const norm = normalizeHandleConnection({
        source: conn.source,
        target: conn.target,
        sourceHandle: conn.sourceHandle,
        targetHandle: conn.targetHandle,
      });
      const srcNode = nodes.find((n) => n.id === norm.source);
      const dstNode = nodes.find((n) => n.id === norm.target);
      if (!srcNode || !dstNode) return false;

      const sH = norm.sourceHandle ?? '';
      const tH = norm.targetHandle ?? '';

      // Prevent nonsensical same-role handle drags (in -> in, out -> out, att_out -> att_out).
      if (sH === 'in' || tH === 'out') return false;
      if (sH === 'att_out' && tH === 'att_out') return false;

      const isFeedbackPort =
        sH === 'feedback' ||
        tH === 'feedback' ||
        sH === 'fb_out' ||
        sH === 'fb_in' ||
        tH === 'fb_in' ||
        tH === 'fb_out';
      if (isFeedbackPort) {
        return srcNode.kind === 'agent' && dstNode.kind === 'agent';
      }

      // Let handleConnectNodes surface explanatory toasts for port limits or reverse-link Back-Flow hints.
      return isValidEdgePair(srcNode.kind, dstNode.kind, 'forward').valid;
    },
    [nodes]
  );

  const leftPad = isMaximized ? 16 : drawerOpen ? 344 : 84;
  const rightPad = isMaximized ? 16 : inspectorOpen ? 336 : 16;
  const topPad = isMaximized ? 16 : 104;
  const bottomPad = logsOpen && !isMaximized ? 256 : 16;

  return (
    <div
      className="w-full h-screen relative studio-canvas"
      onDragEnter={(e) => {
        if (!canEdit || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setFileDragActive(true);
      }}
      onDragOver={(e) => {
        if (!canEdit || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        if (dragDepthRef.current > 0) dragDepthRef.current -= 1;
        if (dragDepthRef.current === 0) setFileDragActive(false);
      }}
      onDrop={(e) => {
        dragDepthRef.current = 0;
        setFileDragActive(false);
        const files = Array.from(e.dataTransfer.files ?? []);
        if (!canEdit || files.length === 0) return;
        e.preventDefault();
        const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        onDropFilesOnCanvas(files, Math.round(pos.x), Math.round(pos.y));
      }}
    >
      <ReactFlow<KinatikReactFlowNode, KinatikReactFlowEdge>
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        connectionMode={ConnectionMode.Loose}
        nodesDraggable={canEdit}
        nodesConnectable={canEdit}
        onNodesChange={handleNodesChange}
        onNodeDragStop={handleNodeDragStop}
        onEdgesChange={handleEdgesChange}
        onConnect={handleConnect}
        isValidConnection={isValidConnection}
        onNodeClick={(_e, node) => {
          if (clickConnect && clickConnect.fromId !== node.id) {
            if (clickConnect.edgeKind === 'feedback') {
              onConnectNodes(clickConnect.fromId, node.id, 'feedback', 'feedback', 'feedback');
            } else {
              onConnectNodes(clickConnect.fromId, node.id, 'out', 'in', clickConnect.edgeKind);
            }
            setClickConnect(null);
            return;
          }
          onSelectNode(node.id, false);
        }}
        onPaneClick={() => {
          onSelectNode(null, false);
          setSelectedEdgeId(null);
          setClickConnect(null);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'move';
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragDepthRef.current = 0;
          setFileDragActive(false);
          if (!canEdit) return;
          const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
          const files = Array.from(e.dataTransfer.files ?? []);
          if (files.length > 0) {
            onDropFilesOnCanvas(files, Math.round(pos.x), Math.round(pos.y));
            return;
          }
          const rawAsset =
            e.dataTransfer.getData('application/kinatik-asset') ||
            e.dataTransfer.getData('application/kuroflow-asset');
          if (rawAsset) {
            try {
              const asset = JSON.parse(rawAsset) as FlowAsset;
              onDropAssetItem(asset, Math.round(pos.x), Math.round(pos.y));
            } catch {
              // Ignore invalid asset drop payload.
            }
            return;
          }
          const raw =
            e.dataTransfer.getData('application/kinatik-item') ||
            e.dataTransfer.getData('application/kuroflow-item');
          if (!raw) return;
          try {
            const item = JSON.parse(raw) as LibraryItem;
            onDropLibraryItem(item, Math.round(pos.x), Math.round(pos.y));
          } catch {
            // Ignore invalid drop payload.
          }
        }}
        snapToGrid
        snapGrid={[12, 12]}
        minZoom={0.25}
        maxZoom={2.4}
        deleteKeyCode={canEdit ? ['Delete', 'Backspace'] : null}
        proOptions={{ hideAttribution: true }}
        fitViewOptions={{ padding: 0.3 }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={24}
          size={1.25}
          bgColor="transparent"
          color={theme === 'light' ? 'rgba(15, 23, 42, 0.18)' : 'rgba(148, 163, 184, 0.22)'}
        />

        {showMiniMap && (
          <MiniMap
            pannable
            zoomable
            style={{
              right: rightPad,
              bottom: bottomPad + 56,
              background: 'var(--kn-surface-low)',
              border: '1px solid var(--kn-outline-variant)',
              borderRadius: 12,
            }}
            maskColor={theme === 'light' ? 'rgba(245, 246, 250, 0.65)' : 'rgba(7, 8, 12, 0.6)'}
            nodeColor="#818CF8"
          />
        )}

        {/* Context Title Header */}
        <Panel position="top-left" style={{ left: leftPad, top: topPad }} className="!m-0 pointer-events-none hidden lg:block">
          <div className="flex flex-col gap-0.5">
            <p className="font-mono text-[11px] text-[var(--kn-text-muted)]">
              {flowCategory} / {flowName}
            </p>
            <p className="text-[13px] font-medium text-[var(--kn-text)] max-w-md truncate">
              {flowDescription || 'Back dot: Input · Front dot: Output · Top/Bottom: Attachments'}
            </p>
          </div>
        </Panel>

        {clickConnect && (
          <Panel position="top-center" style={{ top: topPad }} className="!m-0">
            <div className="px-3.5 py-1.5 rounded-full panel-surface text-[12px] text-[var(--kn-text)] flex items-center gap-2">
              {clickConnect.edgeKind === 'feedback' ? (
                <RotateCcw size={13} className="text-rose-400" />
              ) : (
                <Link2 size={13} className="text-[var(--kn-accent-soft)]" />
              )}
              <span>
                {clickConnect.edgeKind === 'feedback'
                  ? 'Click any connected upstream Agent to send Feedback corrections to (Esc to cancel)'
                  : 'Click any target block to connect (Esc to cancel)'}
              </span>
            </div>
          </Panel>
        )}

        {/* Bottom-Left Zoom, Fit, Tidy, Port Legend & Maximize Controls */}
        <Panel position="bottom-left" style={{ left: leftPad, bottom: bottomPad }} className="!m-0 transition-all duration-150">
          <div className="flex items-center gap-0.5 px-1.5 py-1 rounded-xl panel-surface">
            <button
              type="button"
              onClick={() => void zoomOut({ duration: 180 })}
              title="Zoom out"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06]"
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              onClick={() => void zoomTo(1, { duration: 180 })}
              title="Reset to 100%"
              className="px-2 py-1 rounded-lg font-mono text-[11px] text-[var(--kn-text)] tabular-nums hover:bg-white/[0.06]"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => void zoomIn({ duration: 180 })}
              title="Zoom in"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06]"
            >
              <Plus size={14} />
            </button>
            <div className="w-px h-4 bg-[var(--kn-outline-variant)] mx-1" />
            <button
              type="button"
              onClick={() => void fitView({ padding: 0.3, duration: 220 })}
              title="Fit workflow to view"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06]"
            >
              <Scan size={13} />
              <span className="hidden sm:inline">Fit</span>
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={onTidyLayout}
                title="Tidy layout"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06]"
              >
                <LayoutGrid size={13} />
                <span className="hidden sm:inline">Tidy</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowMiniMap((m) => !m)}
              title="Toggle MiniMap"
              className={`inline-flex items-center justify-center w-7 h-7 rounded-lg transition-colors ${
                showMiniMap
                  ? 'text-[var(--kn-accent-soft)] bg-white/[0.08]'
                  : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06]'
              }`}
            >
              <MapIcon size={13} />
            </button>
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Exit full canvas (Esc)' : 'Maximize canvas'}
              className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06]"
            >
              {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
            <div className="hidden xl:flex items-center gap-2 pl-2 ml-1 border-l border-[var(--kn-outline-variant)] font-mono text-[10px] text-[var(--kn-text-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                In
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Out
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                Attach
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                Back-Flow
              </span>
            </div>
          </div>
        </Panel>

        {/* Bottom-Right Execute Bar + Terminal Logs Toggle */}
        <Panel position="bottom-right" style={{ right: rightPad, bottom: bottomPad }} className="!m-0 transition-all duration-150">
          <div className="flex items-center gap-1.5 p-1.5 rounded-xl panel-surface">
            <button
              type="button"
              onClick={onToggleLogs}
              title="Toggle Logs Terminal"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] font-medium transition-colors ${
                logsOpen
                  ? 'bg-white/[0.1] border-[var(--kn-outline-strong)] text-[var(--kn-text)]'
                  : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
              }`}
            >
              <Terminal size={13} />
              <span>Logs</span>
            </button>

            <button
              type="button"
              onClick={onExecuteOneShot}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg gloss-cta text-[12px] font-medium whitespace-nowrap"
            >
              <Play size={13} fill="currentColor" />
              <span>Run Flow</span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={onQuickAddAgent}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--kn-surface-lowest)] text-[var(--kn-text)] border border-[var(--kn-outline-variant)] text-[12px] font-medium hover:border-[var(--kn-outline-strong)] whitespace-nowrap"
              >
                <Plus size={13} />
                <span>Block</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleDryRun}
              title="Dry-Run simulates steps locally; Live AI calls your configured provider"
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono whitespace-nowrap transition-colors ${
                dryRun
                  ? 'border-amber-500/40 text-[var(--kn-warning)] bg-amber-500/10'
                  : 'border-emerald-500/40 text-[var(--kn-success)] bg-emerald-500/10'
              }`}
            >
              {dryRun ? 'Dry-Run' : 'Live AI'}
            </button>
          </div>
        </Panel>
      </ReactFlow>

      {fileDragActive && (
        <div className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center bg-black/25 backdrop-blur-[1px]">
          <div className="px-6 py-4 rounded-2xl panel-surface border-2 border-dashed border-amber-400/80 flex items-center gap-3 shadow-2xl">
            <Paperclip size={18} className="text-amber-400" />
            <div>
              <p className="text-[13px] font-semibold text-[var(--kn-text)]">Drop files to attach</p>
              <p className="text-[11px] text-[var(--kn-text-muted)]">
                Drop anywhere on canvas for a new Attachment block, or onto an Agent/Attachment node
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Empty Canvas Guide */}
      {nodes.length === 0 && (
        <div className="fixed inset-0 pointer-events-none flex items-center justify-center z-10">
          <div className="p-5 rounded-2xl panel-surface text-center max-w-xs pointer-events-auto">
            <p className="text-[13px] font-medium text-[var(--kn-text)]">Empty Canvas</p>
            <p className="text-[12px] text-[var(--kn-text-muted)] mt-1">
              Open a category on the left rail to drag blocks in, or click below to add an agent.
            </p>
            {canEdit && (
              <button
                type="button"
                onClick={onQuickAddAgent}
                className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg gloss-cta text-[12px] font-medium"
              >
                <Plus size={14} />
                <span>Add Agent</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function WorkflowCanvas(props: WorkflowCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
