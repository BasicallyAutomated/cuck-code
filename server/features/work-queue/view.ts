/** A run as the app sees it (src/api/contract/queue.ts › QueuedRun): times as ISO strings, a turn's prompt left out. */
import type { ParkReason as AppParkReason, QueuedRun as AppQueuedRun } from '../../../src/api/contract/index.ts';
import type { ParkReason } from '@cuckcode/agent-runtime';
import { json, type WorkRunRow } from './repo.ts';

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

export function parkReasonView(reason: ParkReason): AppParkReason {
  switch (reason.kind) {
    case 'strict_pool_used_up':
      return { ...reason, until: iso(reason.until) };
    case 'account_limit':
      return { ...reason, until: iso(reason.until) };
    default:
      return reason;
  }
}

export function queuedRunView(row: WorkRunRow): AppQueuedRun {
  const work = json(row.work);
  return {
    id: row.id,
    projectId: row.project_id,
    work:
      work.kind === 'turn'
        ? { kind: 'turn', sessionId: work.sessionId }
        : work.kind === 'subagent'
          ? { kind: 'subagent', sessionId: work.sessionId, parentSessionId: work.parentSessionId }
          : { kind: 'automation_step', automationRunId: work.automationRunId, stepId: work.stepId },
    state: row.state,
    parked: row.parked === null ? null : parkReasonView(json(row.parked)),
    priority: row.priority,
    attempts: row.attempts,
    checkpoint: row.checkpoint,
    error: row.error,
    enqueuedAt: row.enqueued_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
