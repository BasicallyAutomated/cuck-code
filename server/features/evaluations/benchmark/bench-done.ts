/**
 * The verification gate in a bench trial (A5.43 × A5.44; docs/architecture/end-task-benchmark.md § Arms): the SAME
 * implicit definition of done the server gives a project with none (../../done-definitions/default.ts: typecheck the
 * touched workspace, the changed files' tests), the same harness-change check and the same runtime verifier, with
 * the commands run in the trial's own tree behind its sandbox instead of through the hub's test-job service (a trial
 * tree is no registered project). Under `defaultDone` the turn's known unknowns report it; under `stopGate` too it is
 * the close gate the done stop gate and `finish_task` ask (packages/agent-runtime/src/done/gate.ts).
 *
 * "Before the change" (a red that was already there is never the task's, `runBefore`): the trial tree is a fresh
 * repository at the parent with the agent's work uncommitted, so the before-tree is that work stashed for the run and
 * put back after. The agent's turn is paused at the gate while it runs, so nothing else writes the tree meanwhile.
 */
import type { HarnessOptions } from '@cuckcode/agent-runtime';
import { withCloseGate } from '../../../../packages/agent-runtime/src/done/gate.ts';
import {
  closeTask,
  createDoneVerifier,
  harnessVerifier,
  type DoneVerifier,
} from '../../../../packages/agent-runtime/src/verifier/index.ts';
import type {
  DoneCommandOutcome,
  DoneCommandPort,
  DoneCommandRequest,
  DoneTask,
} from '../../../../packages/agent-runtime/src/verifier/index.ts';
import type { QualitySwitches } from '@cuckcode/agent-runtime/quality';
import { defaultDefinition } from '../../done-definitions/default.ts';
import { harnessChanges } from '../../done-definitions/harness-change.ts';
import { commandLine, couldNotStart, failureLines, worktreeWorkspace } from '../../done-definitions/runner.ts';
import { TEST_FILE, withDefaultLimits, withHarnessCheck } from '../../sessions/session-verifier.ts';
import { benchEnv, run, runShell } from './isolation.ts';

/** A check's command at most this long (a workspace's typecheck, its tests). */
const CHECK_TIMEOUT_MS = 10 * 60_000;
/** The data folder a trial's plans would live in (the app's own default; a trial writes none). */
const DATA_FOLDER = '.cuck';

export interface BenchDoneInput {
  readonly dir: string;
  readonly projectId: string;
  /** The trial's sandbox prefix (empty: none, a proof's fixture). */
  readonly sandbox: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

const tail = (text: string): string => text.trim().split('\n').slice(-1)[0]?.slice(0, 200) ?? '';

/** One check's command in the trial's tree, as the hub's test job would run it. */
async function runCheck(input: BenchDoneInput, request: DoneCommandRequest): Promise<DoneCommandOutcome> {
  const started = Date.now();
  if (request.command === null)
    return { status: 'error', detail: 'the project has no test command', jobId: null, durationMs: 0 };
  const out = await runShell(input.sandbox, commandLine(request.command, request.files, request.expectExit), {
    cwd: input.dir,
    env: benchEnv({ ...input.env, CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' }),
    timeoutMs: request.timeoutMs ?? CHECK_TIMEOUT_MS,
    signal: request.signal,
  });
  const durationMs = Date.now() - started;
  const output = `${out.stdout}\n${out.stderr}`;
  if (out.code === 0) return { status: 'passed', detail: tail(output) || 'exit 0', jobId: null, durationMs };
  const missing = couldNotStart(output);
  if (missing !== null)
    return { status: 'error', detail: `the command could not start: ${missing}`, jobId: null, durationMs };
  return {
    status: 'failed',
    detail: `exit ${String(out.code)}: ${tail(output)}`,
    jobId: null,
    durationMs,
    failures: failureLines(output),
  };
}

/** `git` in the trial tree (outside the sandbox: the tree's own history, never another repository). */
const git = (dir: string, args: readonly string[]) => run('git', args, { cwd: dir });

/** The same check on the tree without the agent's uncommitted work (stashed, then put back); null: no work. */
async function runCheckBefore(input: BenchDoneInput, request: DoneCommandRequest): Promise<DoneCommandOutcome | null> {
  const status = await git(input.dir, ['status', '--porcelain']);
  if (status.code !== 0 || status.stdout.trim() === '') return null;
  const stashed = await git(input.dir, ['stash', 'push', '--include-untracked', '--quiet', '-m', 'bench-before']);
  if (stashed.code !== 0) return null;
  try {
    return await runCheck(input, request);
  } finally {
    // What the check itself left (untracked outputs) goes, then the agent's work comes back exactly.
    await git(input.dir, ['checkout', '--', '.']);
    await git(input.dir, ['clean', '-fdq']);
    await git(input.dir, ['stash', 'pop', '--quiet']);
  }
}

/** The trial's verifier: the implicit definition built from each task's change, with its stated limits. */
export function benchDoneVerifier(input: BenchDoneInput): DoneVerifier {
  const commands: DoneCommandPort = {
    run: (request) => runCheck(input, request),
    runBefore: (request) => runCheckBefore(input, request),
  };
  const workspace = worktreeWorkspace(input.dir);
  const implicit: DoneVerifier = {
    async verify(task, signal) {
      const built = await defaultDefinition({
        projectId: task.projectId,
        worktree: input.dir,
        dataFolder: DATA_FOLDER,
        changedPaths: task.changedPaths,
        testCommand: null,
        now: Date.now(),
      });
      const verdict = await createDoneVerifier({
        definition: () => Promise.resolve(built.definition),
        commands,
        workspace,
        preview: null,
        invariants: () => Promise.resolve([]),
        now: Date.now,
      }).verify(task, signal);
      return { ...verdict, report: withDefaultLimits(verdict.report, built.notCovered) };
    },
  };
  const readBefore = async (file: string): Promise<string | null> => {
    const shown = await git(input.dir, ['show', `HEAD:${file}`]);
    return shown.code === 0 ? shown.stdout : null;
  };
  return withHarnessCheck(implicit, (task, signal) =>
    harnessChanges(task.changedPaths, (file) => workspace.read(file, signal), readBefore),
  );
}

/**
 * The trial runtime's harness under an arm's switches: none with `defaultDone` off (the code as before round two),
 * a reporting verifier with it on, and that verifier as the close gate with `stopGate` on too (as the server does:
 * ../../sessions/session-verifier.ts).
 */
export function benchDoneHarness(input: BenchDoneInput, switches: QualitySwitches): HarnessOptions | undefined {
  if (!switches.defaultDone) return undefined;
  const verifier = benchDoneVerifier(input);
  const taskOf = (request: { readonly session: { readonly id: string }; readonly changedPaths: readonly string[] }) =>
    Promise.resolve<DoneTask>({
      id: `${request.session.id}:task`,
      sessionId: request.session.id,
      projectId: input.projectId,
      changedPaths: request.changedPaths,
      addedTests: request.changedPaths.filter((file) => TEST_FILE.test(file)),
    });
  const report = harnessVerifier(verifier, taskOf);
  const gated = switches.stopGate
    ? withCloseGate(report, async (request) => closeTask(verifier, await taskOf(request), request.signal))
    : report;
  return { dataFolder: DATA_FOLDER, verifier: gated };
}
