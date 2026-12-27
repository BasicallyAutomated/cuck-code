/**
 * A live session's done verifier (A2b.3, A2b.16; ../done-definitions/verifier.ts): when the project has a definition
 * of done, each reply's turn end and `finish_task` report from `projectVerifier` over it, with the definition loaded
 * through the check budget (`definition: host.definition(read, session, reply)`). A skipped verifier depth then runs
 * only the definition's REQUIRED checks; planned mutation testing is added; what the definition requires is never
 * removed. The verdict is kept for the Done panel under the reply's id.
 *
 * Round two (A5.44, docs/architecture/quality-gate.md), switch by switch (../quality/wiring.ts › projectSwitches, read
 * once per reply like the definition):
 *  - `defaultDone`: a project with NO definition gets the implicit one (../done-definitions/default.ts: typecheck the
 *    touched workspace, the changed files' tests), built per check from what the task changed; its limits go in the
 *    known unknowns. Off, such a project keeps the runtime's own report (the tests the turn ran, `TESTS`), as before.
 *  - `stopGate`: the verifier is marked with its CLOSE gate (`withCloseGate`), so the done stop gate and
 *    `finish_task` return a task the definition does not agree with. Off, the verifier only reports, as before; so
 *    it does while the session is writing its tests in tests-first mode (they are meant to fail until approved).
 *
 * The test-job service opens on the first command a check runs; the tree is the session's lane's, else the project's
 * folder. Best effort: a failure is logged and the reply runs with the runtime's own report.
 */
import {
  closeTask,
  harnessVerifier,
  type DoneTask,
  type DoneVerifier,
} from '../../../packages/agent-runtime/src/verifier/index.ts';
import { withCloseGate, type CloseGate } from '../../../packages/agent-runtime/src/done/gate.ts';
import type { DoneDefinition, VerifierReportWithDone } from '../../../packages/agent-runtime/src/contract/done.ts';
import type { VerifierReport } from '../../../packages/agent-runtime/src/done/index.ts';
import type { VerifierRequest } from '../../../packages/agent-runtime/src/planning/index.ts';
import { comparablePath } from '../../../packages/agent-runtime/src/guards/test-paths.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { defaultDefinition } from '../done-definitions/default.ts';
import type { TaskTree } from '../done-definitions/runner.ts';
import { definitionReader } from '../done-definitions/service.ts';
import { projectVerifier } from '../done-definitions/verifier.ts';
import type { HarnessFiles } from '../knowledge/files.ts';
import { projectFilesBefore, projectTestJobs, projectTreeBefore } from '../lanes/tool-ports.ts';
import { harnessChanges, harnessReason } from '../done-definitions/harness-change.ts';
import { withMutationFeedback } from '../quality/lanes/hygiene-ports.ts';
import { worktreeWorkspace } from '../done-definitions/runner.ts';
import type { TreeBefore } from '../done-definitions/runner.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { projectSwitches } from '../quality/wiring.ts';
import { testsFirstPhaseOf } from '../tests-first/access.ts';
import { testChangeCards } from '../tests-first/test-changes.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import type { SessionChecks } from './session-checks.ts';
import { wiringMutant } from './wiring-mutants.ts';

export type SessionVerifier = (request: VerifierRequest) => Promise<VerifierReport | null>;

export const TEST_FILE = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** What the known unknowns say about the implicit definition, whatever it found. */
export const DEFAULT_DONE_LIMITS =
  'the implicit one (no definition of done is accepted for this project): it typechecks the touched workspace and ' +
  'runs the changed files’ tests, and does not claim the change is otherwise complete';

/** The report with what the implicit definition did not reach (its limits, and each file no check covers). */
export function withDefaultLimits(
  report: VerifierReportWithDone,
  notCovered: readonly string[],
): VerifierReportWithDone {
  return {
    ...report,
    checksSkipped: [
      { name: 'definition of done', reason: DEFAULT_DONE_LIMITS },
      ...notCovered.map((reason) => ({ name: 'implicit definition', reason })),
      ...report.checksSkipped,
    ],
  };
}

type DefinitionLoader = (projectId: string, signal: AbortSignal) => Promise<DoneDefinition | null>;

/**
 * The verifier with harness changes made red (../done-definitions/harness-change.ts): a task that changed its checks'
 * own scripts or configuration, or removed a test, is never verified green by them, unless a PERSON approved a
 * `propose_test_change` card naming that file (`approvedOf`: the paths of the session line's approved cards,
 * ../tests-first/test-changes.ts), which is the way through the reason itself points at.
 */
export function withHarnessCheck(
  inner: DoneVerifier,
  changesOf: (task: DoneTask, signal: AbortSignal) => Promise<readonly string[]>,
  approvedOf: (task: DoneTask) => Promise<ReadonlySet<string>> = () => Promise.resolve(new Set()),
): DoneVerifier {
  return {
    async verify(task, signal) {
      const verdict = await inner.verify(task, signal);
      const found = await changesOf(task, signal).catch(() => []);
      const approved = await approvedOf(task).catch((): ReadonlySet<string> => new Set());
      const named = new Set([...approved].map(comparablePath));
      // Each line starts with the changed file as the task named it; both are compared as test protection compares.
      const opened = task.changedPaths.filter((file) => named.has(comparablePath(file)));
      const changes = found.filter((line) => !opened.some((file) => line.startsWith(`${file}: `)));
      if (changes.length === 0) return verdict;
      const red = changes.map(harnessReason);
      return {
        ...verdict,
        reasons: [...red, ...verdict.reasons],
        red: [...red, ...(verdict.red ?? [])],
        unrun: verdict.unrun ?? [],
        report: {
          ...verdict.report,
          agrees: false,
          checksRun: [
            ...changes.map((name) => ({ name: `harness unchanged: ${name}`, ok: false })),
            ...verdict.report.checksRun,
          ],
        },
      };
    },
  };
}

/** The reply's verifier, or null (no definition of done and no implicit one, no harness, or the module is off). */
export async function sessionVerifier(
  services: AppServices,
  principal: Principal,
  session: { readonly id: string; readonly projectId: string },
  replyTaskId: string,
  checks: SessionChecks | null,
  harness: HarnessFiles | null,
): Promise<SessionVerifier | null> {
  if (harness === null || !moduleRuns(services, 'done-definitions')) return null;
  try {
    const read = definitionReader(services);
    const stored = await read(session.projectId);
    const switches = await projectSwitches(services, principal, session.projectId, session.id);
    if (stored === null && !switches.defaultDone) return null;
    // The mutant `definitionUnbudgeted` (verify-session-checks) loads the definition as it is.
    // Survivors of planned mutation testing are fed back as red under `mutationFeedback` (HYGIENE, A5.49).
    const feedbackOn = (load: (projectId: string) => Promise<DoneDefinition | null>): DefinitionLoader =>
      withMutationFeedback(services, principal, load);
    const budgeted = (load: DefinitionLoader): DefinitionLoader =>
      checks === null || wiringMutant(services) === 'definitionUnbudgeted'
        ? load
        : checks.host.definition(load, session.id, replyTaskId);
    const scope = { userId: principal.userId, orgId: principal.org?.id ?? null };
    const project = await withTenant(services.db, scope, (db) =>
      openForCode(db, services, principal, session.projectId, 'read'),
    );
    // None named: the tree's own runner, planned by each test job (../test-runs/commands.ts).
    const defaultTestCommand = project.settings.testCommand;
    const treeOf = async (task: DoneTask): Promise<TaskTree> => {
      const lane = await laneWorkspacesOf(services).laneOfSession(task.projectId, task.sessionId);
      if (lane !== null && lane.tree.machineId === null && !lane.treeRemoved)
        return { worktree: lane.tree.path, branch: lane.branch, base: lane.base, laneId: lane.id, defaultTestCommand };
      return { worktree: project.dir, branch: 'HEAD', base: 'HEAD', laneId: null, defaultTestCommand };
    };
    const invariants = harness.knowledge.harnessOf().invariants ?? (() => Promise.resolve([]));
    const working = () =>
      withTenant(services.db, scope, (db) => openForCode(db, services, principal, session.projectId, 'work'));
    const tests = async () => projectTestJobs(services, await working());
    // Red required checks are judged against the tree before the task's change: a red that was already there is
    // the known unknowns' to name, never the task's to fix (../done-definitions/runner.ts › runBefore).
    const before: TreeBefore = async (task, tree) =>
      projectTreeBefore(services, await working(), {
        worktree: tree.worktree,
        sessionId: task.sessionId,
        laneBase: tree.laneId === null ? null : tree.base,
        changedPaths: task.changedPaths,
      });
    // A stored definition: one verifier, the definition read again at every check (as before round two). None, with
    // `defaultDone` on: the implicit definition, built at each check from that task's change.
    const harnessOf = async (task: DoneTask, signal: AbortSignal): Promise<readonly string[]> => {
      const tree = await treeOf(task);
      const workspace = worktreeWorkspace(tree.worktree);
      const readBefore = await projectFilesBefore(services, await working(), {
        worktree: tree.worktree,
        sessionId: task.sessionId,
        laneBase: tree.laneId === null ? null : tree.base,
      });
      return harnessChanges(task.changedPaths, (file) => workspace.read(file, signal), readBefore);
    };
    const checked: DoneVerifier =
      stored !== null
        ? projectVerifier({
            services,
            tests,
            treeOf,
            invariants,
            before,
            definition: budgeted(feedbackOn((id) => read(id))),
          })
        : {
            async verify(task, signal) {
              const tree = await treeOf(task);
              const implicit = await defaultDefinition({
                projectId: task.projectId,
                worktree: tree.worktree,
                dataFolder: services.config.PROJECT_FOLDER,
                changedPaths: task.changedPaths,
                testCommand: project.settings.testCommand,
                now: services.now().getTime(),
              });
              const verdict = await projectVerifier({
                services,
                tests,
                treeOf: () => Promise.resolve(tree),
                invariants,
                before,
                definition: budgeted(feedbackOn(() => Promise.resolve(implicit.definition))),
              }).verify(task, signal);
              return { ...verdict, report: withDefaultLimits(verdict.report, implicit.notCovered) };
            },
          };
    const cards = testChangeCards(services, principal);
    const verifier = withHarnessCheck(checked, harnessOf, (task) => cards.approvedPaths(task.sessionId));
    const taskOf = (request: VerifierRequest): Promise<DoneTask> =>
      Promise.resolve({
        id: replyTaskId,
        sessionId: request.session.id,
        projectId: request.session.projectId,
        changedPaths: request.changedPaths,
        addedTests: request.changedPaths.filter((path) => TEST_FILE.test(path)),
      });
    const report = harnessVerifier(verifier, taskOf);
    if (!switches.stopGate) return report;
    // Tests-first writing: the new tests are meant to fail until the person approves them (../tests-first/access.ts
    // proves that at the turn's end). The close gate sent such a turn back to make them pass, then ended it not done,
    // so the proof never ran; it only reports here.
    if ((await testsFirstPhaseOf(services, principal, session.id)) === 'writing') return report;
    const close: CloseGate = async (request) => closeTask(verifier, await taskOf(request), request.signal);
    return withCloseGate(report, close);
  } catch (error) {
    services.log.warn({ err: error, sessionId: session.id }, 'sessions: the done verifier could not be built');
    return null;
  }
}
