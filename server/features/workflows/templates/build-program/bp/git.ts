/**
 * Git and the program's durable state for the step tool. The REPOSITORY is the state: every step reads what is
 * already there before it changes anything, so a step re-run after a killed orchestrator does nothing twice (a lane
 * already merged is found by its merge commit, a ledger line already ticked is left alone). What git cannot hold
 * (a batch's base, the lanes sent back) is `<git common dir>/build-program/state.json`, written whole and renamed into
 * place, and always BEFORE the change it describes.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

export function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Git that may fail: its exit code and output. */
export function gitTry(cwd: string, args: readonly string[]): { readonly ok: boolean; readonly out: string } {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { ok: run.status === 0, out: `${run.stdout}${run.stderr}`.trim() };
}

export const head = (cwd: string, ref = 'HEAD'): string => git(cwd, ['rev-parse', ref]);
export const isAncestor = (cwd: string, a: string, b: string): boolean =>
  gitTry(cwd, ['merge-base', '--is-ancestor', a, b]).ok;
export const branchExists = (cwd: string, name: string): boolean =>
  gitTry(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).ok;
export const changedFiles = (cwd: string, from: string, to: string): readonly string[] =>
  git(cwd, ['diff', '--name-only', `${from}...${to}`])
    .split('\n')
    .filter((line) => line !== '');

/** The repository the step runs in (its top level) and where the lanes' trees live beside it. */
export function rootOf(cwd: string): string {
  return git(cwd, ['rev-parse', '--show-toplevel']);
}
export const lanesDir = (root: string): string => path.join(path.dirname(root), `${path.basename(root)}-lanes`);
export const laneDir = (root: string, lane: string): string => path.join(lanesDir(root), lane);
export const laneBranch = (lane: string): string => `lane/${lane}`;

export function commitAll(cwd: string, message: string): boolean {
  git(cwd, ['add', '-A']);
  if (gitTry(cwd, ['diff', '--cached', '--quiet']).ok) return false;
  git(cwd, [
    '-c',
    'user.name=Build Program',
    '-c',
    'user.email=build-program@localhost',
    'commit',
    '-q',
    '-m',
    message,
  ]);
  return true;
}

export interface MergeRecord {
  readonly lane: string;
  readonly commit: string;
  readonly lines: readonly string[];
}

export interface ProgramState {
  /** The batch being merged: the integration head before it, and its lanes (written before the first merge). */
  readonly batch: { readonly base: string; readonly lanes: readonly string[] } | null;
  readonly merged: readonly MergeRecord[];
  /** Lanes the merge queue sent back (a red it traced to them), with why. */
  readonly sentBack: readonly { readonly lane: string; readonly why: string; readonly revert: string | null }[];
  /** Every merge check the queue ran, in order (the proof reads that none was red when pre-flight is on). */
  readonly mergeChecks: readonly {
    readonly lanes: readonly string[];
    readonly green: boolean;
    readonly selected: readonly string[];
    readonly reds: readonly string[];
  }[];
  readonly closed: readonly string[];
  /** Every lane the sweep formed, and its lines (so a send-back blocks its lines, and a merge names them). */
  readonly lanes: Readonly<Record<string, readonly string[]>>;
  /** Every sweep, with the lanes it formed and those it found carried in flight (the soft round barrier). */
  readonly sweeps: readonly {
    readonly at: number;
    readonly lanes: readonly string[];
    readonly inFlight: readonly string[];
  }[];
  /** Where the next wave's integration branch was cut, and what of this wave was still unmerged then. */
  readonly nextBase: {
    readonly wave: string;
    readonly integration: string;
    readonly at: string;
    readonly unmerged: readonly string[];
    readonly atClose: boolean;
  } | null;
  /** Process changes, each with the measurement it rests on (`bp propose`). */
  readonly changes: readonly { readonly change: string; readonly at: number; readonly measurement: string | null }[];
}

const EMPTY: ProgramState = {
  batch: null,
  merged: [],
  sentBack: [],
  mergeChecks: [],
  closed: [],
  lanes: {},
  sweeps: [],
  nextBase: null,
  changes: [],
};

export function stateDir(cwd: string): string {
  const common = git(cwd, ['rev-parse', '--git-common-dir']);
  const dir = path.join(path.isAbsolute(common) ? common : path.join(cwd, common), 'build-program');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function readState(cwd: string): ProgramState {
  const file = path.join(stateDir(cwd), 'state.json');
  if (!existsSync(file)) return EMPTY;
  return { ...EMPTY, ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<ProgramState>) };
}

/**
 * Changes the state under a lock, re-reading it inside: two steps that run at once (the sweep and the next-base cut
 * beside it) each change their own fields and neither loses the other's. [A lost update dropped a lane's lines.]
 */
export function updateState(cwd: string, change: (state: ProgramState) => Partial<ProgramState>): ProgramState {
  const lock = path.join(stateDir(cwd), 'state.lock');
  const until = Date.now() + 30_000;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch {
      // Held by another step; one left by a killed step is stale after a minute.
      try {
        if (Date.now() - statSync(lock).mtimeMs > 60_000) rmSync(lock, { force: true });
      } catch {
        // gone already
      }
      if (Date.now() > until) throw new Error('the program state stayed locked for 30 s');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    const state = readState(cwd);
    const next = { ...state, ...change(state) };
    writeState(cwd, next);
    return next;
  } finally {
    rmSync(lock, { force: true });
  }
}

export function writeState(cwd: string, state: ProgramState): void {
  const file = path.join(stateDir(cwd), 'state.json');
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** The lane's merge commit on `branch` that no later commit reverted, or null. */
export function mergeCommitOf(cwd: string, branch: string, lane: string): string | null {
  const merges = git(cwd, ['log', '--merges', '--format=%H', `--grep=^merge: lane ${lane} `, branch])
    .split('\n')
    .filter((line) => line !== '');
  for (const commit of merges) {
    const reverted = git(cwd, ['log', '--format=%H', `--grep=This reverts commit ${commit}`, branch]);
    if (reverted === '') return commit;
  }
  return null;
}
