/**
 * The acceptance list's host side for one request (round two, HORIZON, A5.46): which tree it lives in, how its
 * commands run, and the context ./service.ts runs over.
 *
 *  - The tree is the session's lane's worktree when it has one on this host, else the project's folder (the same
 *    choice the done verifier makes: ../sessions/session-verifier.ts), so `mark_passing` reads and writes the list
 *    where the agent works. The Code tab's panel reads the project's folder.
 *  - A verify runs as `/bin/sh -c <command>` at the tree's root on this host (local mode: the person's own machine,
 *    where the session's commands run), output kept to its tail, stopped at its timeout or the call's abort.
 *  - A person's read (the panel's routes: `reader` 'person') may adopt the list as it stands; the agent's tools and
 *    the session's start read as 'agent', which adopts only a list exactly as committed (./service.ts).
 *  - `{ "check": "<id>" }` runs that check's command from the project's definition of done (a `tests` check with no
 *    command: the project's test command).
 */
import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { definitionReader } from '../done-definitions/service.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { projectSwitches } from '../quality/wiring.ts';
import { wholeSuiteCommand } from '../test-runs/commands.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { acceptanceDb } from './repo.ts';
import type { AcceptanceContext, AcceptanceTree, RunResult } from './service.ts';

/** How long one verify may run (a test suite) before it is stopped and recorded as not finished. */
export const VERIFY_TIMEOUT_MS = 10 * 60_000;
/** How much output a run keeps while it runs (its tail). */
const KEEP_OUTPUT = 64_000;

/** Runs `command` with `/bin/sh -c` in `cwd`: stdout and stderr together, the tail kept. */
export function runShell(
  command: string,
  cwd: string,
  signal: AbortSignal,
  timeoutMs: number = VERIFY_TIMEOUT_MS,
): Promise<RunResult> {
  return new Promise((resolve) => {
    let output = '';
    const keep = (chunk: Buffer): void => {
      output = (output + chunk.toString('utf8')).slice(-KEEP_OUTPUT);
    };
    const child = spawn('/bin/sh', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'], signal });
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    timer.unref();
    let settled = false;
    const done = (exitCode: number | null, note: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode, output: note === null ? output : `${output}\n(${note})` });
    };
    child.on('error', (error) => {
      done(null, error.name === 'AbortError' ? 'stopped' : error.message);
    });
    child.on('close', (code, killed) => {
      done(code, killed === null ? null : `stopped by ${killed}`);
    });
  });
}

/** A tree on this host's disk: root-relative paths only, never outside it. */
export function diskTree(root: string, checkCommand: (checkId: string) => Promise<string | null>): AcceptanceTree {
  const inside = (relative: string): string => {
    const full = path.resolve(root, relative);
    if (path.isAbsolute(relative) || (full !== root && !full.startsWith(`${root}${path.sep}`)))
      throw new Error(`${relative} is outside the tree`);
    return full;
  };
  return {
    key: root,
    committed: (relative) =>
      new Promise((resolve) => {
        const full = inside(relative);
        execFile(
          'git',
          ['-C', root, 'show', `HEAD:./${path.relative(root, full).split(path.sep).join('/')}`],
          { timeout: 10_000, maxBuffer: 4_000_000 },
          (error, stdout) => {
            resolve(error === null ? stdout : null);
          },
        );
      }),
    async read(relative) {
      try {
        return await readFile(inside(relative), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(relative, text) {
      const full = inside(relative);
      await mkdir(path.dirname(full), { recursive: true });
      // Whole or not at all: a reader never sees half a list.
      const temp = `${full}.${String(process.pid)}.tmp`;
      await writeFile(temp, text, 'utf8');
      await rename(temp, full);
    },
    run: (command, signal) => runShell(command, root, signal),
    checkCommand,
  };
}

/**
 * The command a definition-of-done check runs in the tree at `dir`, or null (a preview or invariants check has none).
 * A `tests` check with no command anywhere runs the tree's own runner (../test-runs/commands.ts).
 */
export function checkCommandOf(
  services: AppServices,
  project: OpenProject,
  dir: string = project.dir,
): (checkId: string) => Promise<string | null> {
  return async (checkId) => {
    if (!moduleRuns(services, 'done-definitions')) return null;
    const definition = await definitionReader(services)(project.id);
    const check = definition?.checks.find((candidate) => candidate.id === checkId);
    if (check === undefined) return null;
    if (check.kind === 'tests') return check.command ?? (await wholeSuiteCommand(dir, project.settings.testCommand));
    if (check.kind === 'build' || check.kind === 'command') return check.command;
    return null;
  };
}

/** The folder a session works in on this host: its lane's worktree, else the project's folder. */
export async function sessionTreeDir(
  services: AppServices,
  project: OpenProject,
  sessionId: string | null,
): Promise<string> {
  if (sessionId === null || !moduleRuns(services, 'lanes')) return project.dir;
  try {
    const lane = await laneWorkspacesOf(services).laneOfSession(project.id, sessionId);
    if (lane !== null && lane.tree.machineId === null && !lane.treeRemoved) return lane.tree.path;
  } catch {
    // No lanes service here: the project's folder.
  }
  return project.dir;
}

/**
 * The context for one request. Every query runs on the app's own handle, never inside a transaction: a verify may run
 * for minutes, and SQLite's one connection must not wait behind it (the progress board's routes do the same, L.7).
 * The switches are read first, in their own transaction.
 */
export async function acceptanceContext(
  services: AppServices,
  principal: Principal,
  projectId: string,
  need: 'read' | 'work',
  sessionId: string | null = null,
  reader: 'person' | 'agent' = 'agent',
): Promise<{ readonly ctx: AcceptanceContext; readonly project: OpenProject }> {
  const switches = await projectSwitches(services, principal, projectId);
  const project = await openForCode(services.db, services, principal, projectId, need);
  const orgId = principal.org?.id ?? project.place.orgId;
  if (orgId === null) throw new Error('the acceptance list needs an organisation');
  const dir = await sessionTreeDir(services, project, sessionId);
  return {
    project,
    ctx: {
      db: acceptanceDb(services.db),
      orgId,
      projectId,
      tree: diskTree(dir, checkCommandOf(services, project, dir)),
      enforced: switches.acceptanceList,
      reader: reader === 'person' ? { kind: 'person', userId: principal.userId } : { kind: 'agent' },
      now: services.now,
    },
  };
}
