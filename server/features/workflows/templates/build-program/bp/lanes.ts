/**
 * A lane: one git worktree beside the repository, on its own branch (`lane/<id>`) from the integration branch, with
 * its own database (a copy of the template, made in seconds) and its own string fragment. The lane agent works in it;
 * the pre-flight merges the latest integration head into it and runs the integrator's own merge check there, and the
 * lane agent fixes the reds in the lane, so the merge queue never sees them. Every step is safe to run again.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mergeCheck, type MergeCheckResult } from './checks.ts';
import type { BuildProgramConfig } from './config.ts';
import { branchExists, changedFiles, git, gitTry, head, laneBranch, laneDir, stateDir } from './git.ts';

export interface LaneEnv {
  readonly dir: string;
  readonly env: NodeJS.ProcessEnv;
}

export function laneEnv(root: string, config: BuildProgramConfig, lane: string, lines: readonly string[]): LaneEnv {
  const dir = laneDir(root, lane);
  return {
    dir,
    env: {
      ...process.env,
      BP_LANE: lane,
      BP_LINES: lines.join(','),
      BP_DB: config.database === null ? '' : path.join(dir, '.lane', `${lane}.db`),
      BP_FRAGMENTS: config.fragments === null ? '' : path.join(dir, config.fragments.dir, lane),
      BP_REDS: path.join(dir, '.lane', 'reds.json'),
    },
  };
}

export function openLane(root: string, config: BuildProgramConfig, lane: string, lines: readonly string[]) {
  const { dir, env } = laneEnv(root, config, lane, lines);
  const branch = laneBranch(lane);
  const created = !existsSync(dir);
  if (created) {
    const exclude = path.join(path.dirname(stateDir(root)), 'info', 'exclude');
    mkdirSync(path.dirname(exclude), { recursive: true });
    if (!existsSync(exclude) || !readFileSync(exclude, 'utf8').includes('.lane/'))
      appendFileSync(exclude, '\n.lane/\n');
    // Never reset a branch that exists: a lane whose tree was lost keeps its commits.
    if (branchExists(root, branch)) git(root, ['worktree', 'add', '-q', dir, branch]);
    else git(root, ['worktree', 'add', '-q', '-b', branch, dir, config.integration]);
  }
  mkdirSync(path.join(dir, '.lane'), { recursive: true });
  const db = env['BP_DB'] ?? '';
  if (config.database !== null && db !== '' && !existsSync(db))
    copyFileSync(path.join(root, config.database.template), db, constants.COPYFILE_FICLONE);
  writeFileSync(path.join(dir, '.lane', 'lane.json'), `${JSON.stringify({ lane, lines, db, branch }, null, 2)}\n`);
  return { lane, dir, db, created, machine: process.env['BP_MACHINE'] ?? null };
}

/**
 * Whether a lane's work is delivered, checked before the step counts as done: the lane's tree is clean (nothing staged,
 * changed or untracked left behind) and its branch holds at least one commit the integration branch does not. Null
 * when it is; otherwise why not. An agent that exits 0 with a non-result ("Waiting on the monitor", an empty answer,
 * its work staged but never committed) fails the step, so a resumed workflow runs it again instead of replaying it
 * from the journal as done (rule policy.results).
 */
export function undelivered(dir: string, integration: string): string | null {
  const status = gitTry(dir, ['status', '--porcelain']);
  if (!status.ok) return `its tree could not be read: ${status.out.slice(-400)}`;
  const left = status.out.split('\n').filter((line) => line.trim() !== '');
  if (left.length > 0)
    return `it left ${String(left.length)} file(s) uncommitted (${left
      .slice(0, 5)
      .map((line) => line.trim().replace(/^\S+\s+/, ''))
      .join(', ')}${left.length > 5 ? ', …' : ''})`;
  const ahead = gitTry(dir, ['rev-list', '--count', `${integration}..HEAD`]);
  if (!ahead.ok) return `its commits could not be counted: ${ahead.out.slice(-400)}`;
  if (Number(ahead.out) === 0) return `its branch has no commit beyond ${integration}`;
  return null;
}

function agent(config: BuildProgramConfig, verb: 'work' | 'fix', lane: LaneEnv, id: string, lines: readonly string[]) {
  const [command, ...args] = config.laneAgent;
  if (command === undefined) throw new Error('the config names no lane agent (laneAgent)');
  const run = spawnSync(command, [...args, verb, id, lines.join(',')], {
    cwd: lane.dir,
    env: lane.env,
    encoding: 'utf8',
    timeout: 60 * 60_000,
  });
  if (run.status !== 0)
    throw new Error(`the lane agent's ${verb} on ${id} exited ${String(run.status)}: ${run.stderr.slice(-800)}`);
  // An exit of 0 is not a result: the step counts as done only once its deliverable is on the lane's branch.
  const missing = undelivered(lane.dir, config.integration);
  if (missing !== null) throw new Error(`the lane agent's ${verb} on ${id} is not delivered: ${missing}`);
  return { lane: id, head: head(lane.dir) };
}

export function workLane(root: string, config: BuildProgramConfig, lane: string, lines: readonly string[]) {
  const env = laneEnv(root, config, lane, lines);
  if (!existsSync(env.dir)) throw new Error(`lane ${lane} is not open on this machine`);
  return agent(config, 'work', env, lane, lines);
}

export function fixLane(root: string, config: BuildProgramConfig, lane: string, lines: readonly string[]) {
  const env = laneEnv(root, config, lane, lines);
  return agent(config, 'fix', env, lane, lines);
}

/** The pre-flight's check: the latest integration head merged in, then the integrator's own merge check. */
export function checkLane(
  root: string,
  config: BuildProgramConfig,
  lane: string,
  lines: readonly string[],
): MergeCheckResult & { readonly lane: string; readonly base: string } {
  const { dir, env } = laneEnv(root, config, lane, lines);
  const base = head(root, config.integration);
  const merged = gitTry(dir, [
    '-c',
    'user.name=Build Program',
    '-c',
    'user.email=build-program@localhost',
    'merge',
    '-q',
    '--no-edit',
    config.integration,
  ]);
  let result: MergeCheckResult;
  if (!merged.ok) {
    gitTry(dir, ['merge', '--abort']);
    result = { green: false, selected: [], reds: [{ check: 'conflict', files: [], output: merged.out.slice(-1500) }] };
  } else result = mergeCheck(config, dir, changedFiles(dir, base, 'HEAD'), base, env, lane);
  writeFileSync(env['BP_REDS'] ?? path.join(dir, '.lane', 'reds.json'), `${JSON.stringify(result.reds, null, 2)}\n`);
  return { ...result, lane, base };
}
