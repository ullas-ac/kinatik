import { Cron } from 'croner';
import { FlowNode, FlowRecord } from '../shared/types.js';
import { KinatikStore } from './db.js';
import { WorkflowExecutor } from './executor.js';

interface ScheduledJobEntry {
  flowId: string;
  nodeId: string;
  job: Cron;
}

/**
 * Manages live one-time and periodic schedules for published/enabled Schedule trigger blocks.
 */
export class TriggerScheduler {
  private readonly jobs: ScheduledJobEntry[] = [];

  constructor(
    private readonly store: KinatikStore,
    private readonly executor: WorkflowExecutor
  ) {}

  /** Re-scan all flows and synchronize active Croner jobs. */
  public reloadAll(): void {
    this.stopAll();
    const list = this.store.listFlows();
    for (const item of list) {
      if (item.status !== 'published') continue;
      const flow = this.store.getFlow(item.id);
      if (!flow) continue;
      this.registerFlowSchedules(flow);
    }
  }

  private registerFlowSchedules(flow: FlowRecord): void {
    for (const node of flow.nodes) {
      if (node.kind !== 'trigger' || node.triggerConfig?.type !== 'schedule') continue;
      if (!node.triggerConfig.enabled) continue;

      const scheduleExpr = this.resolveSchedulePattern(node);
      if (!scheduleExpr) continue;

      try {
        const job = new Cron(
          scheduleExpr,
          { maxRuns: node.triggerConfig.scheduleMode === 'once' ? 1 : undefined },
          () => {
            const latestFlow = this.store.getFlow(flow.id);
            if (!latestFlow) return;
            this.executor.startRun({
              flow: latestFlow,
              mode: 'from_block',
              startNodeId: node.id,
              triggerSource:
                node.triggerConfig?.scheduleMode === 'once' ? 'Schedule (One-time)' : 'Schedule (Periodic)',
              inputPayload: { scheduledAt: new Date().toISOString(), nodeId: node.id },
            });
          }
        );
        this.jobs.push({ flowId: flow.id, nodeId: node.id, job });
      } catch {
        // Ignore invalid user-entered cron expressions until corrected in the studio UI.
      }
    }
  }

  private resolveSchedulePattern(node: FlowNode): string | Date | null {
    const cfg = node.triggerConfig;
    if (!cfg) return null;
    if (cfg.scheduleMode === 'once') {
      if (!cfg.runAt) return null;
      const target = new Date(cfg.runAt);
      if (Number.isNaN(target.getTime()) || target.getTime() <= Date.now()) {
        return null;
      }
      return target;
    }
    return cfg.cron?.trim() || null;
  }

  public activeCount(): number {
    return this.jobs.length;
  }

  public stopAll(): void {
    while (this.jobs.length > 0) {
      const entry = this.jobs.pop()!;
      entry.job.stop();
    }
  }
}
