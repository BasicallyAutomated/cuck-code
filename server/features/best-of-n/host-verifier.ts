/**
 * The verifier a server uses for an attempt (A5.9): the project's STORED definition of done, read again at every
 * check (done-definitions › `definitionReader`), its commands run through the HOST'S COMMAND PORT on the lane's tree
 * (the project's test-job service, ../lanes/tool-ports.ts › `projectTestJobs`, by ./wiring.ts; `commands` lets a host
 * or a test give another), mutation testing on that tree, the project's invariants, and the verdict recorded for the
 * Done panel. A project with no definition of done does NOT agree: an attempt nothing scores is never picked.
 */
import {
  createDoneVerifier,
  type DoneCommandPort,
  type DoneVerifier,
} from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { Invariant } from '../../../packages/agent-runtime/src/invariants/index.ts';
import type { AppServices } from '../../core/module.ts';
import { worktreeWorkspace, type TaskTree } from '../done-definitions/runner.ts';
import { definitionReader, recordVerdict } from '../done-definitions/service.ts';
import type { CuckGitService } from '../git/service.ts';
import type { AttemptVerifierPort } from './types.ts';
import { doneVerifierPort } from './verifier-port.ts';

export interface HostVerifierOptions {
  readonly services: Pick<AppServices, 'db' | 'now'>;
  readonly git: Pick<CuckGitService, 'changedFiles'>;
  /** The host's command port for one attempt's tree (a server: its test-job service over the lane's tree). */
  readonly commands: (tree: TaskTree) => Promise<DoneCommandPort>;
  /** The project's own test command, for a `tests` check that names none. */
  readonly defaultTestCommand: string | null;
  readonly invariants: (projectId: string, signal: AbortSignal) => Promise<readonly Invariant[]>;
}

export function hostVerifierPort(options: HostVerifierOptions): AttemptVerifierPort {
  const read = definitionReader(options.services);
  const now = (): number => options.services.now().getTime();
  return {
    async verify(request, signal) {
      const tree: TaskTree = {
        worktree: request.lane.tree.path,
        branch: request.lane.branch,
        base: request.lane.base,
        laneId: request.lane.id,
        defaultTestCommand: options.defaultTestCommand,
      };
      const runtime = createDoneVerifier(
        {
          definition: (projectId) => read(projectId),
          commands: await options.commands(tree),
          workspace: worktreeWorkspace(tree.worktree),
          preview: null,
          invariants: options.invariants,
          now,
        },
        { requireDefinition: true },
      );
      const recording: DoneVerifier = {
        async verify(task, inner) {
          const verdict = await runtime.verify(task, inner);
          await recordVerdict(options.services, {
            projectId: task.projectId,
            taskId: task.id,
            sessionId: request.sessionId,
            report: verdict.report,
          });
          return verdict;
        },
      };
      return doneVerifierPort(recording, options.git).verify(request, signal);
    },
  };
}
