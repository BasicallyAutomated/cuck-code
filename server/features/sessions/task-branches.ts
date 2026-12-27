/**
 * A branch per task (A2b.10; DESIGN § Lanes, § Merging): every task an agent works gets its own lane, so its own
 * branch `task/<taskId>/<slug>` and worktree, and `main` moves only through the merge queue. Opening it twice answers
 * the same lane (the branch is found by the task's id, whatever its title became).
 *
 *  - REVIEW: what the branch changed against its base (`CuckGitService.compare`), with the lane's test state and
 *    merge readiness: the Code tab's review view (src/features/code/views/review).
 *  - PUSH (optional): the branch to an explicit outside remote the server allows (`CODE_PUSH_REMOTES`; empty means
 *    none, and there is never a default), with a credential by reference to a project secret
 *    (server/features/git/push.ts). The answer and the log carry `[secret:NAME]`, never the value.
 *
 * Its routes are ./task-branch-routes.ts (contract src/api/contract/task-review.ts).
 */
import type {
  LaneWorker,
  PermissionMode,
  CodeTaskBranchPush,
  CodeTaskReview,
} from '../../../src/api/contract/index.ts';
import type { Secret } from '../../core/secrets/index.ts';
import type { PushRemotePolicy } from '../git/push.ts';
import { LaneError, type LaneService } from '../lanes/service.ts';
import { OPEN_STATUSES, type CuckLane, type LaneStore } from '../lanes/store.ts';

export interface TaskRef {
  readonly projectId: string;
  readonly taskId: string;
  readonly title: string;
  /** The session that works it (its worker and opener), or null for a person's task. */
  readonly session: { readonly id: string; readonly name: string } | null;
  readonly claims?: readonly string[];
  readonly mode?: PermissionMode;
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function slugOf(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug === '' ? 'task' : slug;
}

/** The task's branch name: `task/<taskId>/<slug>`. */
export function taskBranchName(taskId: string, title: string): string {
  if (!SAFE_ID.test(taskId)) throw new LaneError('invalid', 'a task id is letters, digits, dot, dash or underscore');
  return `task/${taskId}/${slugOf(title)}`;
}

export class TaskBranches {
  readonly #lanes: LaneService;
  readonly #store: LaneStore;

  constructor(options: { readonly lanes: LaneService; readonly store: LaneStore }) {
    this.#lanes = options.lanes;
    this.#store = options.store;
  }

  /** The task's lane (the newest one whose branch carries its id), or null. */
  async laneOf(projectId: string, taskId: string): Promise<CuckLane | null> {
    const prefix = `task/${taskId}/`;
    const lanes = (await this.#store.listByProject(projectId)).filter((lane) => lane.branch.startsWith(prefix));
    return lanes.find((lane) => OPEN_STATUSES.has(lane.status)) ?? lanes.at(-1) ?? null;
  }

  /** Opens the task's own branch and lane, or answers the one it already has. */
  async open(task: TaskRef): Promise<CuckLane> {
    const found = await this.laneOf(task.projectId, task.taskId);
    if (found !== null && OPEN_STATUSES.has(found.status)) return found;
    const workers: LaneWorker[] = task.session === null ? [] : [{ kind: 'session', ...task.session }];
    const branch = taskBranchName(task.taskId, task.title);
    const opened = await this.#lanes.open({
      projectId: task.projectId,
      title: task.title,
      branch: found === null ? branch : `${branch}-${String(Date.now())}`,
      claims: task.claims ?? [],
      mode: task.mode ?? 'ask',
      workers,
      openedBy: task.session?.id ?? null,
    });
    return opened.lane;
  }

  /** The review view's data: the branch against its base, with the lane's state. */
  async review(projectId: string, taskId: string): Promise<CodeTaskReview> {
    const lane = await this.laneOf(projectId, taskId);
    if (lane === null) throw new LaneError('not_found', 'that task has no branch yet');
    const comparison = await this.#lanes.git.compare(lane.base, lane.branch);
    const summary = (await this.#lanes.list(projectId)).find((entry) => entry.id === lane.id);
    return {
      taskId,
      projectId,
      laneId: lane.id,
      title: lane.title,
      branch: lane.branch,
      base: lane.base,
      head: comparison.head,
      mergeBase: comparison.mergeBase,
      status: lane.status,
      ahead: summary?.ahead ?? null,
      behind: summary?.behind ?? null,
      testState: lane.lastTest?.status ?? null,
      mergeReady: summary?.mergeReady ?? false,
      commits: comparison.commits,
      files: comparison.files,
    };
  }

  /** Pushes the task's branch to an explicit, allowed outside remote with a credential by reference. */
  async push(
    projectId: string,
    taskId: string,
    request: { readonly remote: string | null; readonly credential: { secret: string; username?: string } | null },
    deps: {
      readonly policy: PushRemotePolicy;
      readonly secret: (name: string) => Promise<Secret | null>;
      readonly log?: (line: string) => void;
    },
  ): Promise<CodeTaskBranchPush> {
    const lane = await this.laneOf(projectId, taskId);
    if (lane === null) throw new LaneError('not_found', 'that task has no branch yet');
    return this.#lanes.git.push({ branch: lane.branch, ...request }, deps);
  }
}
