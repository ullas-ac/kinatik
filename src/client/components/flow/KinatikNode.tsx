import {
  Handle,
  Node,
  NodeProps,
  NodeToolbar,
  Position,
} from '@xyflow/react';
import {
  Bot,
  Check,
  Copy,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Music,
  Paperclip,
  Play,
  Plug,
  Plus,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { EdgeKind, FlowNode, MAX_NODE_PORTS } from '../../../shared/types';
import { NodeGlyph } from '../NodeGlyphs';

export interface KinatikNodeData extends Record<string, unknown> {
  flowNode: FlowNode;
  portsUsed: number;
  connectedHandles: string[];
  stepStatus?: string;
  latencyMs?: number;
  canEdit: boolean;
  isConnectSource: boolean;
  isFeedbackSource?: boolean;
  canStartFeedback?: boolean;
  onQuickCreateNext: (fromNodeId: string, kind: 'agent' | 'mcp' | 'skill' | 'prompt' | 'attachment' | 'output') => void;
  onStartClickConnect: (nodeId: string, edgeKind?: EdgeKind) => void;
  onRunFromBlock: (nodeId: string) => void;
  onOpenInspector: (nodeId: string) => void;
  onUpdateNodeText?: (nodeId: string, text: string) => void;
  onDropFilesOnNode?: (nodeId: string, files: File[]) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
}

export type KinatikReactFlowNode = Node<KinatikNodeData, 'kinatik'>;

const AGENT_RADIAL_PORTS: Array<{
  id: string;
  angle: number;
  position: Position;
  role: 'input' | 'output' | 'attachment' | 'feedback';
  title: string;
}> = [
  { id: 'out', angle: 0, position: Position.Right, role: 'output', title: 'Output (front)' },
  { id: 'att_1', angle: Math.PI / 4, position: Position.Bottom, role: 'attachment', title: 'Attachment port' },
  { id: 'att_2', angle: Math.PI / 2, position: Position.Bottom, role: 'attachment', title: 'Attachment port' },
  { id: 'att_3', angle: (3 * Math.PI) / 4, position: Position.Bottom, role: 'attachment', title: 'Attachment port' },
  {
    id: 'feedback',
    angle: (7 * Math.PI) / 8,
    position: Position.Bottom,
    role: 'feedback',
    title: 'Feedback loop (connect between downstream & upstream Agents)',
  },
  { id: 'in', angle: Math.PI, position: Position.Left, role: 'input', title: 'Input (back)' },
  { id: 'att_4', angle: (5 * Math.PI) / 4, position: Position.Top, role: 'attachment', title: 'Attachment port' },
  { id: 'att_5', angle: (3 * Math.PI) / 2, position: Position.Top, role: 'attachment', title: 'Attachment port' },
  { id: 'att_6', angle: (7 * Math.PI) / 4, position: Position.Top, role: 'attachment', title: 'Attachment port' },
];

/**
 * Custom React Flow node enforcing exact connector semantics per block kind:
 * - Input Trigger: 2 connectors (Input left, Output right)
 * - Output Trigger: 1 connector (Input left only)
 * - Prompt / Rule / Skill: 1 attachment dot (att_out) that fans out to multiple Agents
 * - Agent / MCP: 8 radial ports (Input, Output, and 6 Attachment ports)
 */
export function KinatikNode({ data, selected }: NodeProps<KinatikReactFlowNode>) {
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [editingCard, setEditingCard] = useState(false);
  const [fileDropHover, setFileDropHover] = useState(false);
  const {
    flowNode,
    portsUsed,
    connectedHandles,
    stepStatus,
    latencyMs,
    canEdit,
    isConnectSource,
    isFeedbackSource,
    canStartFeedback,
    onQuickCreateNext,
    onStartClickConnect,
    onRunFromBlock,
    onOpenInspector,
    onUpdateNodeText,
    onDropFilesOnNode,
    onDuplicateNode,
    onDeleteNode,
  } = data;

  const isRunning = stepStatus === 'running';
  const isDone = stepStatus === 'completed';
  const isErr = stepStatus === 'error';
  const isTrigger = flowNode.kind === 'trigger';
  const isOutput = flowNode.kind === 'output';
  const isAttachmentBlock =
    flowNode.kind === 'prompt' ||
    flowNode.kind === 'rule' ||
    flowNode.kind === 'skill' ||
    flowNode.kind === 'attachment';

  const toolbar = (
    <NodeToolbar isVisible={selected} position={Position.Top} offset={14} className="z-30">
      <div className="flex flex-col items-center">
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="nodrag nopan flex items-center gap-0.5 p-1 rounded-full panel-surface"
        >
          {canEdit && !isOutput && !isAttachmentBlock && (
            <button
              type="button"
              title="Add connected next block"
              onClick={() => setQuickAddOpen((v) => !v)}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                quickAddOpen
                  ? 'bg-[var(--kn-accent)] text-white'
                  : 'text-[var(--kn-text)] hover:bg-white/[0.08]'
              }`}
            >
              <Plus size={14} strokeWidth={2} />
            </button>
          )}
          {canEdit && !isOutput && (
            <button
              type="button"
              title="Connect to another block"
              onClick={() => onStartClickConnect(flowNode.id, 'forward')}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                isConnectSource && !isFeedbackSource
                  ? 'bg-[var(--kn-accent)] text-white'
                  : 'text-[var(--kn-text)] hover:bg-white/[0.08]'
              }`}
            >
              <Link2 size={13} strokeWidth={1.9} />
            </button>
          )}
          {canEdit && flowNode.kind === 'agent' && (
            <button
              type="button"
              disabled={!canStartFeedback && !isFeedbackSource}
              title={
                canStartFeedback || isFeedbackSource
                  ? 'Connect Feedback loop to any upstream Agent'
                  : 'Connect a forward Agent -> Agent link first to enable Feedback'
              }
              onClick={() => onStartClickConnect(flowNode.id, 'feedback')}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                isFeedbackSource
                  ? 'bg-rose-500 text-white'
                  : 'text-rose-400 hover:bg-rose-500/15'
              }`}
            >
              <RotateCcw size={13} strokeWidth={2} />
            </button>
          )}
          <button
            type="button"
            title="Run from this block"
            onClick={() => onRunFromBlock(flowNode.id)}
            className="w-7 h-7 rounded-full flex items-center justify-center text-emerald-400 hover:bg-white/[0.08] transition-colors"
          >
            <Play size={13} strokeWidth={2} />
          </button>
          <button
            type="button"
            title="Configure block"
            onClick={() => onOpenInspector(flowNode.id)}
            className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--kn-text)] hover:bg-white/[0.08] transition-colors"
          >
            <SlidersHorizontal size={13} strokeWidth={1.9} />
          </button>
          {canEdit && (
            <button
              type="button"
              title="Duplicate block"
              onClick={() => onDuplicateNode(flowNode.id)}
              className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--kn-text)] hover:bg-white/[0.08] transition-colors"
            >
              <Copy size={13} strokeWidth={1.8} />
            </button>
          )}
          {canEdit && (
            <>
              <div className="w-px h-4 bg-[var(--kn-outline-variant)] mx-0.5" />
              <button
                type="button"
                title="Delete block (Del)"
                onClick={() => onDeleteNode(flowNode.id)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--kn-text-muted)] hover:text-[var(--kn-error)] hover:bg-[var(--kn-error-container)] transition-colors"
              >
                <Trash2 size={13} strokeWidth={1.9} />
              </button>
            </>
          )}
        </div>

        {quickAddOpen && canEdit && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="nodrag nopan mt-1.5 p-1.5 rounded-xl panel-surface flex items-center gap-1"
          >
            {[
              { kind: 'agent' as const, label: 'Agent', icon: <Bot size={13} className="text-indigo-400" /> },
              { kind: 'mcp' as const, label: 'MCP', icon: <Plug size={13} className="text-orange-400" /> },
              { kind: 'prompt' as const, label: 'Prompt', icon: <FileText size={13} className="text-amber-400" /> },
              { kind: 'skill' as const, label: 'Skill', icon: <Zap size={13} className="text-amber-400" /> },
              { kind: 'attachment' as const, label: 'Attach', icon: <Paperclip size={13} className="text-amber-400" /> },
              { kind: 'output' as const, label: 'Output Trigger', icon: <Send size={13} className="text-cyan-400" /> },
            ].map((opt) => (
              <button
                key={opt.kind}
                type="button"
                onClick={() => {
                  onQuickCreateNext(flowNode.id, opt.kind);
                  setQuickAddOpen(false);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--kn-text)] hover:bg-white/[0.08] transition-colors whitespace-nowrap"
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </NodeToolbar>
  );

  // Attachment Card: filename-only boxes (no preview), accepts dropped OS files, fans out via att_out
  if (flowNode.kind === 'attachment') {
    const attached = flowNode.attachments ?? [];
    const shown = attached.slice(0, 4);
    const remaining = attached.length - shown.length;
    return (
      <>
        {toolbar}
        <div
          onDoubleClick={() => onOpenInspector(flowNode.id)}
          onDragOver={(e) => {
            if (!canEdit || !e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            e.stopPropagation();
            setFileDropHover(true);
          }}
          onDragLeave={() => setFileDropHover(false)}
          onDrop={(e) => {
            const files = Array.from(e.dataTransfer.files ?? []);
            if (!canEdit || files.length === 0) return;
            e.preventDefault();
            e.stopPropagation();
            setFileDropHover(false);
            onDropFilesOnNode?.(flowNode.id, files);
          }}
          className={`relative w-[228px] rounded-xl px-3 py-2.5 gloss-card transition-all cursor-grab active:cursor-grabbing ${
            selected || isRunning || fileDropHover ? 'border-[#818CF8] ring-2 ring-[#5E5CE6]/25' : ''
          }`}
        >
          <Handle
            id="att_out"
            type="source"
            position={Position.Bottom}
            isConnectable={canEdit}
            title="Attach Files to Agent(s)"
            className="!w-3 !h-3 !bg-amber-400 !border !border-[var(--kn-bg)] hover:scale-125 transition-transform"
          />
          <div className="flex items-center justify-between gap-1 mb-1.5">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wide text-amber-400">
              <Paperclip size={11} />
              <span className="truncate max-w-[125px]">{flowNode.label}</span>
            </span>
            <span className="font-mono text-[9px] text-[var(--kn-text-muted)]">
              {attached.length} file{attached.length === 1 ? '' : 's'} · {portsUsed} linked
            </span>
          </div>

          {attached.length === 0 ? (
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => onOpenInspector(flowNode.id)}
              className="nodrag w-full py-2.5 px-2 rounded-lg border border-dashed border-[var(--kn-outline-variant)] hover:border-amber-400/60 bg-[var(--kn-surface-lowest)]/70 flex flex-col items-center gap-1 text-[10.5px] text-[var(--kn-text-muted)] transition-colors"
            >
              <Upload size={12} className="text-amber-400" />
              <span>Drop files here or click to attach</span>
            </button>
          ) : (
            <div className="flex flex-col gap-1">
              {shown.map((att) => (
                <div
                  key={att.id}
                  title={att.name}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {att.kind === 'image' ? (
                      <ImageIcon size={11} className="text-sky-400 shrink-0" />
                    ) : att.kind === 'video' ? (
                      <Film size={11} className="text-violet-400 shrink-0" />
                    ) : att.kind === 'audio' ? (
                      <Music size={11} className="text-amber-400 shrink-0" />
                    ) : (
                      <FileText size={11} className="text-emerald-400 shrink-0" />
                    )}
                    <span className="text-[10.5px] font-medium text-[var(--kn-text)] truncate">{att.name}</span>
                  </div>
                  <span className="text-[9px] font-mono uppercase text-[var(--kn-text-muted)] shrink-0">
                    {att.kind}
                  </span>
                </div>
              ))}
              {remaining > 0 && (
                <span className="text-[9.5px] font-mono text-[var(--kn-text-muted)] pl-1">
                  +{remaining} more file(s)
                </span>
              )}
            </div>
          )}
        </div>
      </>
    );
  }

  // Prompt / Rule Cards: inline worksheet editing + single attachment dot (att_out) to fan out to Agents
  if (flowNode.shape === 'card') {
    const rawContent = flowNode.fullText ?? flowNode.preview ?? '';
    const showEditor = canEdit && (editingCard || !rawContent.trim());
    return (
      <>
        {toolbar}
        <div
          className={`relative w-[216px] rounded-xl px-3 py-2.5 gloss-card transition-all cursor-grab active:cursor-grabbing ${
            selected || isRunning ? 'border-[#818CF8] ring-2 ring-[#5E5CE6]/25' : ''
          }`}
        >
          <Handle
            id="att_out"
            type="source"
            position={Position.Bottom}
            isConnectable={canEdit}
            title="Attach to Agent(s)"
            className="!w-3 !h-3 !bg-amber-400 !border !border-[var(--kn-bg)] hover:scale-125 transition-transform"
          />
          <div className="flex items-center justify-between gap-1 mb-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wide text-[var(--kn-accent-soft)]">
              {flowNode.label}
            </span>
            <span className="font-mono text-[9px] text-[var(--kn-text-muted)]">{portsUsed} linked</span>
          </div>
          {showEditor ? (
            <textarea
              rows={3}
              value={rawContent}
              autoFocus={selected && !rawContent.trim()}
              placeholder="Type prompt right here..."
              onMouseDown={(e) => e.stopPropagation()}
              onFocus={() => setEditingCard(true)}
              onBlur={() => setEditingCard(false)}
              onChange={(e) => onUpdateNodeText?.(flowNode.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.currentTarget.blur();
                  setEditingCard(false);
                }
              }}
              className="nodrag nopan nowheel w-full resize-none rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] focus:border-[var(--kn-accent-soft)] px-2 py-1.5 text-[11px] leading-[1.4] text-[var(--kn-text)] placeholder-[var(--kn-text-muted)] outline-none cursor-text"
            />
          ) : (
            <p
              onMouseDown={(e) => {
                if (canEdit) e.stopPropagation();
              }}
              onClick={(e) => {
                if (!canEdit) return;
                e.stopPropagation();
                setEditingCard(true);
              }}
              title={canEdit ? 'Click to edit prompt directly on canvas' : undefined}
              className="nodrag text-[11px] leading-[1.4] text-[var(--kn-text)] whitespace-pre-wrap line-clamp-4 cursor-text hover:bg-white/[0.04] rounded-md px-1 py-0.5 -mx-1 transition-colors"
            >
              {rawContent || 'Click to write prompt...'}
            </p>
          )}
        </div>
      </>
    );
  }

  // Skill Squircle: single attachment dot (att_out) that can fan out to multiple Agents
  if (flowNode.shape === 'square') {
    return (
      <>
        {toolbar}
        <div
          onDoubleClick={() => onOpenInspector(flowNode.id)}
          className="relative w-[60px] h-[60px] group cursor-grab active:cursor-grabbing"
        >
          {isRunning && (
            <svg
              width="72"
              height="72"
              viewBox="0 0 72 72"
              className="absolute -left-[6px] -top-[6px] pointer-events-none node-ring-spin z-20"
            >
              <circle
                cx="36"
                cy="36"
                r="33"
                fill="none"
                stroke="#30D158"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeDasharray="68 150"
              />
            </svg>
          )}
          <div
            className={`w-[60px] h-[60px] rounded-2xl flex items-center justify-center transition-all ${
              selected || isRunning ? 'gloss-node-selected' : 'gloss-node'
            }`}
          >
            <NodeGlyph glyph={flowNode.glyph} size={22} />
          </div>
          <Handle
            id="att_out"
            type="source"
            position={Position.Bottom}
            title="Attach Skill to Agent(s)"
            isConnectable={canEdit}
            className="!w-3 !h-3 !bg-amber-400 !border !border-[var(--kn-bg)] hover:scale-125 transition-transform"
          />
          <div className="absolute left-1/2 -translate-x-1/2 top-[72px] whitespace-nowrap pointer-events-none">
            <p className="text-[11px] font-medium text-[var(--kn-text)]">{flowNode.label}</p>
          </div>
        </div>
      </>
    );
  }

  const triggerType = flowNode.triggerConfig?.type;
  const displaySubtitle = isTrigger
    ? triggerType === 'whatsapp'
      ? 'WhatsApp'
      : triggerType === 'schedule'
        ? 'Schedule'
        : triggerType === 'email'
          ? 'Email'
          : triggerType === 'slack'
            ? 'Slack'
            : triggerType === 'teams'
              ? 'Teams'
              : 'API'
    : isOutput
      ? flowNode.outputTarget ?? 'log'
      : null;

  // Determine exact port layout:
  // - Input Trigger: Input (left) + Output (right)
  // - Output Trigger: Input (left) only
  // - MCP: 8 radial ports (Input, Output, and 6 Attachment ports)
  // - Agent: 8 radial ports + 1 dedicated rose Feedback port
  const portSpecs = isOutput
    ? AGENT_RADIAL_PORTS.filter((p) => p.id === 'in')
    : isTrigger
      ? AGENT_RADIAL_PORTS.filter((p) => p.id === 'in' || p.id === 'out')
      : flowNode.kind === 'agent'
        ? AGENT_RADIAL_PORTS
        : AGENT_RADIAL_PORTS.filter((p) => p.role !== 'feedback');

  return (
    <>
      {toolbar}
      <div
        onDoubleClick={() => onOpenInspector(flowNode.id)}
        onDragOver={(e) => {
          if (!canEdit || flowNode.kind !== 'agent' || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          e.stopPropagation();
          setFileDropHover(true);
        }}
        onDragLeave={() => setFileDropHover(false)}
        onDrop={(e) => {
          const files = Array.from(e.dataTransfer.files ?? []);
          if (!canEdit || flowNode.kind !== 'agent' || files.length === 0) return;
          e.preventDefault();
          e.stopPropagation();
          setFileDropHover(false);
          onDropFilesOnNode?.(flowNode.id, files);
        }}
        className="relative w-[64px] h-[64px] group cursor-grab active:cursor-grabbing"
      >
        {isRunning && (
          <svg
            width="78"
            height="78"
            viewBox="0 0 78 78"
            className="absolute -left-[7px] -top-[7px] pointer-events-none node-ring-spin z-20"
          >
            <circle
              cx="39"
              cy="39"
              r="36"
              fill="none"
              stroke={`url(#kinatikSpinGrad-${flowNode.id})`}
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeDasharray="100 140"
            />
            <defs>
              <linearGradient
                id={`kinatikSpinGrad-${flowNode.id}`}
                x1="0"
                y1="0"
                x2="78"
                y2="78"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#30D158" />
                <stop offset="100%" stopColor="#818CF8" />
              </linearGradient>
            </defs>
          </svg>
        )}

        <div
          className={`relative w-[64px] h-[64px] rounded-full flex items-center justify-center transition-all ${
            selected || isRunning || fileDropHover
              ? 'gloss-node-selected'
              : isErr
                ? 'gloss-node border-rose-400/80'
                : isDone
                  ? 'gloss-node border-emerald-400/80'
                  : 'gloss-node'
          }`}
        >
          <NodeGlyph glyph={flowNode.glyph} size={23} />
        </div>

        {isDone && (
          <span className="absolute -top-1.5 -left-1.5 z-10 w-4 h-4 rounded-full bg-emerald-500 text-black flex items-center justify-center shadow pointer-events-none">
            <Check size={10} strokeWidth={3} />
          </span>
        )}

        {flowNode.shortCode ? (
          <span className="absolute -top-1.5 -right-2 z-10 px-1.5 py-0.5 rounded-md bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[9px] text-[var(--kn-text)] shadow pointer-events-none">
            {flowNode.shortCode}
          </span>
        ) : latencyMs && latencyMs > 0 ? (
          <span
            className={`absolute -top-1.5 -right-2 z-10 px-1.5 py-0.5 rounded-md bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[9px] tabular-nums shadow pointer-events-none ${
              isErr ? 'text-[var(--kn-error)]' : 'text-[var(--kn-success)]'
            }`}
          >
            {latencyMs}ms
          </span>
        ) : null}

        {portSpecs.map((spec) => {
          const left = 32 + Math.cos(spec.angle) * 32;
          const top = 32 + Math.sin(spec.angle) * 32;
          const isConnected = connectedHandles.includes(spec.id);

          const roleClass =
            spec.role === 'input'
              ? isConnected
                ? '!bg-sky-400 opacity-100'
                : '!bg-sky-400/80 opacity-85 group-hover:opacity-100'
              : spec.role === 'output'
                ? isConnected
                  ? '!bg-emerald-400 opacity-100'
                  : '!bg-emerald-400/80 opacity-85 group-hover:opacity-100'
                : spec.role === 'feedback'
                  ? isConnected
                    ? '!bg-rose-500 opacity-100'
                    : '!bg-rose-400/90 opacity-85 group-hover:opacity-100 hover:!bg-rose-400'
                  : isConnected
                    ? '!bg-amber-400 opacity-100'
                    : '!bg-[#565B73] opacity-40 group-hover:opacity-100 hover:!bg-amber-400';

          const sizeClass =
            spec.role === 'attachment'
              ? '!w-[6.5px] !h-[6.5px]'
              : '!w-[8px] !h-[8px]';

          return (
            <Handle
              key={spec.id}
              id={spec.id}
              type="source"
              position={spec.position}
              isConnectable={canEdit && portsUsed < MAX_NODE_PORTS}
              title={spec.title}
              style={{
                left,
                top,
                transform: 'translate(-50%, -50%)',
              }}
              className={`${sizeClass} !min-w-0 !min-h-0 !rounded-full !border !border-[var(--kn-bg)] transition-transform hover:scale-150 ${roleClass}`}
            />
          );
        })}

        <div className="absolute left-1/2 -translate-x-1/2 top-[72px] whitespace-nowrap text-center pointer-events-none">
          <p className="text-[11px] font-medium text-[var(--kn-text)] tracking-[-0.01em]">{flowNode.label}</p>
          {displaySubtitle && (
            <p className="font-mono text-[9px] text-[var(--kn-text-muted)] uppercase tracking-wider">
              {displaySubtitle}
            </p>
          )}
        </div>
      </div>
    </>
  );
}
