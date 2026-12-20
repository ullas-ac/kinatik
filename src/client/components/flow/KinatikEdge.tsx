import {
  BaseEdge,
  Edge,
  EdgeLabelRenderer,
  EdgeProps,
  getBezierPath,
} from '@xyflow/react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { EdgeKind } from '../../../shared/types';

export interface KinatikEdgeData extends Record<string, unknown> {
  label?: string;
  color?: string;
  dashed?: boolean;
  edgeKind?: EdgeKind;
  maxFeedbackLoops?: number;
  isRunning?: boolean;
  canEdit?: boolean;
  onUpdateMaxLoops?: (edgeId: string, nextMax: number) => void;
  onDeleteEdge?: (edgeId: string) => void;
}

export type KinatikReactFlowEdge = Edge<KinatikEdgeData, 'kinatik'>;

/**
 * Custom animated Bezier edge supporting standard forward wires and directional Feedback Loop wires.
 */
export function KinatikEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<KinatikReactFlowEdge>) {
  const isFeedback = data?.edgeKind === 'feedback';
  const [bezierPath, bezierLabelX, bezierLabelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  // Offset feedback wires cleanly underneath horizontal forward wires so FEEDBACK pills do not overlap forward edges or nodes.
  let edgePath = bezierPath;
  let labelX = bezierLabelX;
  let labelY = bezierLabelY;
  if (isFeedback) {
    const midX = (sourceX + targetX) / 2;
    const archDrop = Math.max(96, Math.min(180, Math.abs(targetX - sourceX) * 0.34));
    const ctrlY = Math.max(sourceY, targetY) + archDrop;
    edgePath = `M ${sourceX} ${sourceY} Q ${midX} ${ctrlY} ${targetX} ${targetY}`;
    labelX = 0.25 * sourceX + 0.5 * midX + 0.25 * targetX;
    // Place pill slightly below the quadratic vertex so the dashed path clears the -/+ controls visually too.
    labelY = 0.25 * sourceY + 0.5 * ctrlY + 0.25 * targetY + 18;
  }

  const isRunning = Boolean(data?.isRunning);
  const dashed = Boolean(data?.dashed) || isFeedback;
  const strokeColor = selected
    ? '#FF453A'
    : isRunning
      ? isFeedback
        ? '#FB7185'
        : '#818CF8'
      : isFeedback
        ? 'rgba(244, 63, 94, 0.78)'
        : 'rgba(148, 163, 184, 0.42)';

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: strokeColor,
          strokeWidth: selected || isRunning ? 2.2 : isFeedback ? 1.8 : 1.45,
          strokeDasharray: isRunning ? '6 5' : dashed ? '5 4' : undefined,
          transition: 'stroke 240ms cubic-bezier(0.22, 1, 0.36, 1), stroke-width 220ms ease',
        }}
        className={isRunning ? 'edge-running' : undefined}
      />

      {(data?.label || isFeedback || selected) && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              // Fix: keep selected edge controls above elevated edges/nodes and stop canvas/edge pointer interception on press.
              zIndex: selected ? 2000 : 1,
              pointerEvents: selected ? 'all' : 'none',
            }}
            onPointerDown={selected ? (e) => e.stopPropagation() : undefined}
            onMouseDown={selected ? (e) => e.stopPropagation() : undefined}
            className="nodrag nopan flex items-center gap-1"
          >
            {(data?.label || isFeedback) && (
              <div
                className={`px-1.5 py-0.5 rounded-md border flex items-center gap-1 shadow ${
                  isFeedback
                    ? 'bg-rose-500/15 border-rose-400/50 text-rose-300'
                    : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)]'
                }`}
              >
                {isFeedback ? (
                  <RotateCcw size={9} className="text-rose-400" />
                ) : (
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: data?.color || '#818CF8' }}
                  />
                )}
                <span className="font-mono text-[10px] text-[var(--kn-text-muted)]">
                  {isFeedback
                    ? `FEEDBACK · max ${Math.max(1, data?.maxFeedbackLoops ?? 1)}x`
                    : data?.label || ''}
                </span>
              </div>
            )}
            {selected && isFeedback && data?.canEdit && data.onUpdateMaxLoops && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full panel-surface text-[10px] font-mono text-[var(--kn-text)] shadow-md"
              >
                <button
                  type="button"
                  disabled={(data.maxFeedbackLoops ?? 1) <= 1}
                  title="Decrease max feedback loops (min 1x)"
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const cur = Math.max(1, data.maxFeedbackLoops ?? 1);
                    if (cur > 1) data.onUpdateMaxLoops?.(id, cur - 1);
                  }}
                  className="min-w-[20px] min-h-[18px] inline-flex items-center justify-center rounded hover:bg-[var(--kn-accent-soft)]/15 hover:text-[var(--kn-accent-soft)] disabled:opacity-30"
                >
                  −
                </button>
                <span className="px-0.5 select-none">{Math.max(1, data.maxFeedbackLoops ?? 1)}x</span>
                <button
                  type="button"
                  disabled={(data.maxFeedbackLoops ?? 1) >= 10}
                  title="Increase max feedback loops (max 10x)"
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const cur = Math.max(1, data.maxFeedbackLoops ?? 1);
                    if (cur < 10) data.onUpdateMaxLoops?.(id, cur + 1);
                  }}
                  className="min-w-[20px] min-h-[18px] inline-flex items-center justify-center rounded hover:bg-[var(--kn-accent-soft)]/15 hover:text-[var(--kn-accent-soft)] disabled:opacity-30"
                >
                  +
                </button>
              </div>
            )}
            {selected && data?.canEdit && data.onDeleteEdge && (
              <button
                type="button"
                title="Disconnect edge"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  data.onDeleteEdge?.(id);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full panel-surface text-[10px] font-medium text-[var(--kn-error)] hover:bg-[var(--kn-error-container)] shadow-md"
              >
                <Trash2 size={11} />
                <span>Disconnect</span>
              </button>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
