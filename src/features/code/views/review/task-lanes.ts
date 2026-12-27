/** Which lanes are tasks' (A2b.10): a task's branch is `task/<taskId>/<slug>` (server/features/sessions/task-branches.ts). */
import type { LaneSummary } from '../../../../api/contract/index.ts';

export interface TaskLane {
  readonly taskId: string;
  readonly lane: LaneSummary;
}

/** The task lanes among `lanes`, newest last, one per task (the open one when a task has several). */
export function taskLanes(lanes: readonly LaneSummary[]): TaskLane[] {
  const byTask = new Map<string, TaskLane>();
  for (const lane of lanes) {
    const match = /^task\/([^/]+)\//.exec(lane.branch);
    const taskId = match?.[1];
    if (taskId === undefined) continue;
    const previous = byTask.get(taskId);
    const open = lane.status !== 'merged' && lane.status !== 'abandoned';
    if (previous === undefined || open) byTask.set(taskId, { taskId, lane });
  }
  return [...byTask.values()];
}
