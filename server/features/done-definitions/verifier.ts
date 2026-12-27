/**
 * The project verifier a session's host builds (A2b.3, A2b.4): the runtime's definition-of-done verifier over the
 * project's stored definition (read again at every check), the test-job service, the task's worktree, the project's
 * invariants and, when the hosting has one, its preview probe. `verifyAndRecord` runs it and keeps the verdict for the
 * Code tab's Done panel. A session host passes its check budget's `definition` (A2b.16: `host.definition(read, …)`,
 * server/features/sessions/session-verifier.ts) so a skipped verifier depth runs only the required checks; `tests`
 * may be opened lazily, on the first command a check runs.
 */
import {
  closeTask,
  createDoneVerifier,
  type CloseOutcome,
  type DoneTask,
  type DoneVerifier,
  type PreviewProbe,
} from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { Invariant } from '../../../packages/agent-runtime/src/invariants/index.ts';
import type { DoneDefinition } from '../../../packages/agent-runtime/src/contract/done.ts';
import type { AppServices } from '../../core/module.ts';
import type { TestJobService } from '../test-runs/service.ts';
import { testJobCommands, worktreeWorkspace, type TaskTree, type TreeBefore } from './runner.ts';
import { definitionReader, recordVerdict } from './service.ts';

export interface ProjectVerifierOptions {
  readonly services: Pick<AppServices, 'db' | 'now'>;
  /** The test-job service, or how to open it (on the first command a check runs). */
  readonly tests: TestJobService | (() => Promise<TestJobService>);
  readonly treeOf: (task: DoneTask) => Promise<TaskTree>;
  readonly invariants: (projectId: string, signal: AbortSignal) => Promise<readonly Invariant[]>;
  readonly preview?: PreviewProbe | null;
  /** The definition loader; default the project's stored definition, read again at every check. */
  readonly definition?: (projectId: string, signal: AbortSignal) => Promise<DoneDefinition | null>;
  /** How to build the task's tree before its change: red required checks are then judged against it (./runner.ts). */
  readonly before?: TreeBefore;
}

export interface ProjectVerifier extends DoneVerifier {
  /** The close gate, with the verdict kept on the project. */
  close(task: DoneTask, signal: AbortSignal): Promise<CloseOutcome>;
}

export function projectVerifier(options: ProjectVerifierOptions): ProjectVerifier {
  const reader = definitionReader(options.services);
  const definition = options.definition ?? ((projectId: string) => reader(projectId));
  const now = (): number => options.services.now().getTime();
  const given = options.tests;
  let opened: Promise<TestJobService> | null = null;
  const tests = (): Promise<TestJobService> =>
    typeof given === 'function' ? (opened ??= given()) : Promise.resolve(given);
  // One runtime verifier per task, bound to that task's tree: two tasks verified at once never share a workspace.
  const verify: DoneVerifier['verify'] = async (task, signal) => {
    const tree = await options.treeOf(task);
    const verifier = createDoneVerifier({
      definition,
      commands: {
        run: async (request) => testJobCommands(await tests(), () => Promise.resolve(tree), now).run(request),
        ...(options.before === undefined
          ? {}
          : {
              runBefore: async (request) =>
                (await testJobCommands(await tests(), () => Promise.resolve(tree), now, options.before).runBefore?.(
                  request,
                )) ?? null,
            }),
      },
      workspace: worktreeWorkspace(tree.worktree),
      preview: options.preview ?? null,
      invariants: options.invariants,
      now,
    });
    const verdict = await verifier.verify(task, signal);
    await recordVerdict(options.services, {
      projectId: task.projectId,
      taskId: task.id,
      sessionId: task.sessionId,
      report: verdict.report,
    });
    return verdict;
  };
  return { verify, close: (task, signal) => closeTask({ verify }, task, signal) };
}
