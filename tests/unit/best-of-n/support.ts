/**
 * Fixtures of the A5.9 pure proofs: a real git repository, the REAL lanes service over it (one worktree per attempt), a
 * scripted agent that writes and commits its answer in its attempt's own tree, and a verifier that reads the answer
 * back from the tree. `loadMutant` loads a feature file with one source line changed.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CoordinationService } from '../../../server/features/coordination/service.ts';
import { localGitRunner } from '../../../server/features/git/runner.ts';
import { CuckGitService } from '../../../server/features/git/service.ts';
import { LaneService } from '../../../server/features/lanes/service.ts';
import { MemoryLaneStore } from '../../../server/features/lanes/store.ts';
import type {
  Approach,
  AttemptAgentPort,
  AttemptVerifierPort,
  BestOfNBudget,
  BestOfNService as Service,
  BranchRemoverPort,
  CheckBudgetPort,
} from '../../../server/features/best-of-n/index.ts';
import { MemoryBestOfNStore } from '../../../server/features/best-of-n/store.ts';

const SERVER = path.resolve(import.meta.dirname, '../../../server/features');
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();

/** Loads `best-of-n/<file>` with ONE line changed; refuses a mutation that matches nothing. */
export async function loadMutant<T>(file: string, from: string, to: string): Promise<T> {
  const original = path.join(SERVER, 'best-of-n', file);
  const source = readFileSync(original, 'utf8');
  if (!source.includes(from)) throw new Error(`mutation did not apply to best-of-n/${file}: ${from}`);
  const copy = path.join(SERVER, 'best-of-n', `mutant-${String(Date.now())}-${file}`);
  copyFileSync(original, copy);
  try {
    writeFileSync(copy, source.replace(from, to));
    return (await import(/* @vite-ignore */ pathToFileURL(copy).href)) as T;
  } finally {
    rmSync(copy, { force: true });
  }
}

/** What one scripted attempt does: the answer it commits, what it spends, and the order it finishes in. */
export interface Script {
  readonly answer: string;
  readonly spentUsd: number;
}

export const approach = (label: string): Approach => ({ label, model: null, instructions: `work it the ${label} way` });

export interface World {
  readonly dir: string;
  readonly git: CuckGitService;
  readonly lanes: LaneService;
  readonly service: Service;
  readonly agents: ScriptedAgents;
  readonly clock: { now: number };
  readonly removed: string[];
}

export class ScriptedAgents implements AttemptAgentPort {
  readonly stopped: string[] = [];
  readonly #spent = new Map<string, number>();
  readonly #git: CuckGitService;
  readonly #script: Readonly<Record<string, Script>>;

  constructor(git: CuckGitService, script: Readonly<Record<string, Script>>) {
    this.#git = git;
    this.#script = script;
  }

  async start(request: Parameters<AttemptAgentPort['start']>[0]): Promise<{ sessionId: string }> {
    const script = this.#script[request.approach.label];
    if (script === undefined) throw new Error(`no script for ${request.approach.label}`);
    await writeFile(path.join(request.lane.tree.path, 'answer.txt'), `${script.answer}\n`);
    await this.#git.commit({
      worktree: request.lane.tree.path,
      message: `feat: ${request.approach.label} attempt`,
      paths: null,
      trailers: { 'Cuck-Lane': request.lane.id },
    });
    const sessionId = `session-${request.approach.label}`;
    this.#spent.set(sessionId, script.spentUsd);
    return { sessionId };
  }

  stop(sessionId: string): Promise<void> {
    this.stopped.push(sessionId);
    return Promise.resolve();
  }

  spentUsd(sessionId: string): Promise<number> {
    return Promise.resolve(this.#spent.get(sessionId) ?? 0);
  }
}

/** The definition of done here: the committed answer file says `correct`. Read from the attempt's own tree. */
export const answerVerifier: AttemptVerifierPort = {
  async verify(request) {
    const text = await readFile(path.join(request.lane.tree.path, 'answer.txt'), 'utf8');
    return text.includes('correct')
      ? { agrees: true, reasons: [] }
      : { agrees: false, reasons: [`wrong answer: ${text.trim()}`] };
  },
};

export interface WorldOptions {
  readonly script: Readonly<Record<string, Script>>;
  readonly service?: typeof Service;
  readonly budget?: BestOfNBudget;
  readonly graceMs?: number;
}

export async function world(options: WorldOptions): Promise<World> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc96-bon-')));
  git(dir, 'init', '-q', '-b', 'main');
  await writeFile(path.join(dir, 'README.md'), '# project\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: start');
  const service = new CuckGitService({
    runner: localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: dir, ...IDENTITY } }),
    repoRoot: dir,
    worktreesDir: path.join(dir, 'worktrees'),
    person: null,
    runHooks: false,
  });
  const graceMs = options.graceMs ?? 60 * 60 * 1000;
  const clock = { now: 1_000_000 };
  const lanes = new LaneService({
    store: new MemoryLaneStore(),
    git: service,
    coordination: new CoordinationService({ visibility: { canSee: () => Promise.resolve(false) } }),
    cleanupAfterMs: graceMs,
    now: () => clock.now,
  });
  const agents = new ScriptedAgents(service, options.script);
  const removed: string[] = [];
  const branches: BranchRemoverPort = {
    remove(branch) {
      removed.push(branch);
      git(dir, 'branch', '-D', branch);
      return Promise.resolve();
    },
  };
  const budget: CheckBudgetPort | undefined =
    options.budget === undefined ? undefined : { forProject: () => Promise.resolve(options.budget as BestOfNBudget) };
  const Impl = options.service ?? (await import('../../../server/features/best-of-n/service.ts')).BestOfNService;
  return {
    dir,
    git: service,
    lanes,
    agents,
    clock,
    removed,
    service: new Impl({
      store: new MemoryBestOfNStore(),
      lanes,
      agents,
      verifier: answerVerifier,
      branches,
      graceMs,
      now: () => clock.now,
      ...(budget === undefined ? {} : { budget }),
    }),
  };
}

export const task = { id: 'task-1', title: 'Fix the parser', instructions: 'Make the parser handle nested lists.' };
