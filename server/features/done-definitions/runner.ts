/**
 * The verifier's host side on the server (A2b.3, A2b.4): every command a definition of done runs, the mutants'
 * test runs included, goes through the test-job service (server/features/test-runs: a snapshot of the task's tree,
 * placed on a machine, cached by tree and command), and the workspace is the task's own worktree on disk.
 *
 *  - `tests` with no command: the project's own test command (`defaultTestCommand`), else the tree's own runner (the
 *    job plans it: ../test-runs/commands.ts), never every file under plain node;
 *  - a test file list is appended to the command (the job runs exactly those files; with no command, each with its
 *    package's runner);
 *  - `expectExit` other than 0: the command is wrapped so the job passes exactly when it exits with that code;
 *  - a run that does not settle within its timeout is `timed_out` (the job itself carries on and is cached);
 *  - a run that could not START (exit 127, "command not found", "No module named pytest", vitest's "No test files
 *    found", a missing package binary) is `error`, never `failed`: nothing the task changes can turn it green, so it
 *    must never send a task back (it is listed as not run);
 *  - `failures` are read from the output (a test's name, a type error without its position) so a red the change made
 *    is told from one that was there before it (`runBefore`: the same command on the tree before the change, when
 *    the host gives a way to build that tree).
 */
import { readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  DoneCommandOutcome,
  DoneCommandPort,
  DoneCommandRequest,
  DoneTask,
  VerifierWorkspace,
} from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { StartTestsRequest, TestJobService, TestJobView } from '../test-runs/service.ts';

/** Where a task's tree is, and which branch decides staleness. */
export interface TaskTree {
  readonly worktree: string;
  readonly branch: string;
  readonly base: string;
  readonly laneId: string | null;
  /** The project's test command, for a `tests` check that names none; null: the tree's own runner. */
  readonly defaultTestCommand: string | null;
}

const quote = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`;

/**
 * What a test job runs for a check: its command line, or, with no command (a `tests` check in a project that names
 * none), the tree's own runner on `files`, planned by the job (../test-runs/commands.ts).
 */
export function jobCommand(
  command: string | null,
  files: readonly string[] | null,
  expectExit: number,
): Pick<StartTestsRequest, 'command' | 'files'> {
  if (command !== null) return { command: commandLine(command, files, expectExit) };
  return files === null || files.length === 0 ? { command: null } : { command: null, files };
}

/** The command line a check runs. */
export function commandLine(command: string, files: readonly string[] | null, expectExit: number): string {
  const full = files === null || files.length === 0 ? command : `${command} ${files.map(quote).join(' ')}`;
  return expectExit === 0 ? full : `( ${full} ); test $? -eq ${String(expectExit)}`;
}

function detailOf(view: TestJobView): string {
  const at = view.snapshot.slice(0, 7);
  if (view.summary !== null && view.summary.total > 0) {
    const counts =
      view.summary.failed > 0
        ? `${String(view.summary.failed)} of ${String(view.summary.total)} failed`
        : `${String(view.summary.passed)} of ${String(view.summary.total)} passed`;
    return `${counts} on ${at}${view.cached ? ' (cached)' : ''}`;
  }
  // A run that never produced results says why (its last line: a refused placement, a host refusal, a crash), so a
  // known unknown reads "error on 072e363: <the reason>", never a bare "error" (local test 1, 2026-11-26).
  const why = view.status === 'error' ? lastLine(view.output) : '';
  return `${view.status} on ${at}${view.cached ? ' (cached)' : ''}${why === '' ? '' : `: ${why}`}`;
}

/** The last non-empty line of a run's output, cut to 300 characters ('' for none). */
function lastLine(output: string | null | undefined): string {
  const lines = (output ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return (lines.at(-1) ?? '').slice(0, 300);
}

/** Output that says the command could not start, whatever it exited with (see the header). */
const COULD_NOT_START = [
  /\bcommand not found\b/i,
  /^(?:sh|bash|zsh|\/bin\/sh)(?::\s*\d+)?:\s*\S+:\s*(?:command )?not found/im,
  /\bexit(?:ed with)? (?:code|status) 127\b/i,
  /\bNo module named '?(?:pytest|mypy)'?/,
  /\bNo test files found\b/i,
  /\bERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL\b.*\bnot found\b/i,
  /\bCannot find module ['"][^'"]*(?:vitest|jest|mocha|ava|typescript)[^'"]*['"]/,
  /\bnpm (?:ERR!|error) could not determine executable to run\b/i,
  /\bThis is not the tsc command you are looking for\b/,
];

export function couldNotStart(output: string | null): string | null {
  if (output === null) return null;
  for (const pattern of COULD_NOT_START) {
    const found = pattern.exec(output);
    if (found !== null) return found[0].trim().slice(0, 160);
  }
  return null;
}

/** A line without its terminal colour codes (`ESC[…m`). */
const ESC = String.fromCharCode(27);
const stripColour = (line: string): string =>
  line
    .split(ESC)
    .map((part, at) => (at === 0 ? part : part.replace(/^\[[0-9;]*m/, '')))
    .join('');

/** Most failure lines read from one run. */
const MAX_FAILURES = 500;

/**
 * What failed, one stable line each, from a run's output: TypeScript errors without their position, TAP's `not ok`
 * names, vitest's and jest's failing tests, pytest's `FAILED` ids, mypy's errors. Empty: nothing could be named.
 */
export function failureLines(output: string | null): readonly string[] {
  if (output === null) return [];
  const found = new Set<string>();
  for (const raw of output.split('\n')) {
    const line = stripColour(raw).trim();
    const ts =
      /^(.+?)\(\d+,\d+\): error (TS\d+): (.*)$/.exec(line) ?? /^(.+?):\d+:\d+ - error (TS\d+): (.*)$/.exec(line);
    if (ts !== null) found.add(`${ts[1] ?? ''}: ${ts[2] ?? ''} ${ts[3] ?? ''}`);
    const tap = /^\s*not ok \d+ - (.+?)(?:\s+#.*)?$/.exec(line);
    if (tap !== null) found.add(`test: ${tap[1] ?? ''}`);
    const vitest = /^(?:FAIL|×|✗|✕)\s+(.+?)(?:\s+\d+ms)?$/.exec(line);
    if (vitest !== null) found.add(`test: ${vitest[1] ?? ''}`);
    const pytest = /^FAILED (\S+)/.exec(line);
    if (pytest !== null) found.add(`test: ${pytest[1] ?? ''}`);
    const mypy = /^(.+?\.pyi?):\d+(?::\d+)?: error: (.*)$/.exec(line);
    if (mypy !== null) found.add(`${mypy[1] ?? ''}: ${mypy[2] ?? ''}`);
    if (found.size >= MAX_FAILURES) break;
  }
  return [...found];
}

/**
 * The commit of the task's tree as it was before its change, or null (no such tree can be built). A host gives it to
 * have red checks judged against it (`runBefore`).
 */
export type TreeBefore = (task: DoneTask, tree: TaskTree) => Promise<BeforeTree | null>;

/** The tree before a change: its commit, and the files the change ADDED (they are not in it). */
export interface BeforeTree {
  readonly commit: string;
  readonly added: readonly string[];
}

export function testJobCommands(
  tests: TestJobService,
  treeOf: (task: DoneTask) => Promise<TaskTree>,
  now: () => number = Date.now,
  before?: TreeBefore,
): DoneCommandPort {
  const runAt = async (request: DoneCommandRequest, at: string | undefined): Promise<DoneCommandOutcome> => {
    const { task, command, files, expectExit, label, timeoutMs } = request;
    const started = now();
    const tree = await treeOf(task);
    const base = command ?? tree.defaultTestCommand;
    // Only a `command` check expects another exit, and it always names its command.
    if (base === null && expectExit !== 0) {
      return {
        status: 'error',
        detail: 'the check names no command to expect an exit from',
        jobId: null,
        durationMs: 0,
      };
    }
    const job = await tests.start({
      projectId: task.projectId,
      sessionId: task.sessionId,
      laneId: tree.laneId,
      worktree: tree.worktree,
      branch: tree.branch,
      base: tree.base,
      ...jobCommand(base, files, expectExit),
      targeted: false,
      label: `done: ${label}${at === undefined ? '' : ' (before the change)'}`,
      ...(at === undefined ? {} : { at }),
    });
    let timer: NodeJS.Timeout | undefined;
    const timeout =
      timeoutMs === null
        ? null
        : new Promise<'timeout'>((resolve) => {
            timer = setTimeout(() => {
              resolve('timeout');
            }, timeoutMs);
          });
    try {
      const settled = await (timeout === null ? tests.settled(job.id) : Promise.race([tests.settled(job.id), timeout]));
      const durationMs = now() - started;
      if (settled === 'timeout') {
        return {
          status: 'timed_out',
          detail: `still running after ${String(timeoutMs)} ms`,
          jobId: job.id,
          durationMs,
        };
      }
      const status = settled.status === 'queued' || settled.status === 'running' ? 'error' : settled.status;
      const missing = status === 'failed' ? couldNotStart(settled.output) : null;
      if (missing !== null) {
        return { status: 'error', detail: `the command could not start: ${missing}`, jobId: settled.id, durationMs };
      }
      return {
        status,
        detail: detailOf(settled),
        jobId: settled.id,
        durationMs,
        ...(status === 'failed' ? { failures: failureLines(settled.output) } : {}),
      };
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    run: (request) => runAt(request, undefined),
    ...(before === undefined
      ? {}
      : {
          async runBefore(request) {
            const tree = await treeOf(request.task);
            const at = await before(request.task, tree).catch(() => null);
            if (at === null) return null;
            // A check that names a file the change ADDED has nothing to run before it: never "already red".
            const named = `${request.command ?? ''} ${(request.files ?? []).join(' ')}`;
            if (at.added.some((file) => named.includes(file))) return null;
            return runAt(request, at.commit);
          },
        }),
  };
}

/** The task's worktree as the verifier's workspace: root-relative paths only, never outside it. */
export function worktreeWorkspace(worktree: string): VerifierWorkspace {
  const inside = async (relative: string): Promise<string> => {
    if (path.isAbsolute(relative)) throw new Error(`${relative} is not a root-relative path`);
    const root = await realpath(worktree);
    const full = path.resolve(root, relative);
    if (full !== root && !full.startsWith(`${root}${path.sep}`)) throw new Error(`${relative} is outside the tree`);
    return full;
  };
  return {
    async read(relative) {
      try {
        return await readFile(await inside(relative), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(relative, content) {
      await writeFile(await inside(relative), content, 'utf8');
    },
  };
}
