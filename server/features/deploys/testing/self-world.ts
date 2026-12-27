/**
 * The D.7 proofs' world (../verify-local-self.test.ts, ../verify-local-self-turn.test.ts): a canonical repo with a
 * running build and the commits after it, the REAL deploy runner over a pretend machine (./fake-self-target.ts), an
 * app folder, and the calls a person makes on the deploy card (`answer`: with the person's press key, as the app's
 * window sends it; `answerAsScript`: the launch token alone, as a session's own Bash could).
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import type { ApprovalRequest, CursorPage } from '../../../../src/api/contract/index.ts';
import { RunnerClient } from '../../../../deploy-runner/src/client.ts';
import type { JobRecord } from '../../../../deploy-runner/src/types.ts';
import { REQUIRED_OUTCOMES, SELF_UPDATE_VERIFY } from '../self-clearance.ts';
import { buildIdOf } from '../self-plan-rules.ts';
import { startFakeSelfTarget, SELF_TARGET, type FakeSelfTarget } from './fake-self-target.ts';
import { launcherEnv, type Engine, type Line } from './launch.ts';

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface Canonical {
  readonly repo: string;
  readonly c0: string;
  readonly c1: string;
  readonly c2: string;
  readonly side: string;
}

/** The canonical repo: c0 runs, c1 adds a migration, c2 (on main) edits an applied one, `side` is off main. */
export function canonicalRepo(dir: string): Canonical {
  const repo = join(dir, 'canonical');
  mkdirSync(repo, { recursive: true });
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '/usr/bin:/bin',
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.invalid',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.invalid',
      },
    }).trim();
  const write = (path: string, text: string): void => {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  const commit = (subject: string): string => {
    git('add', '-A');
    git('commit', '-q', '-m', subject);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  write('server/core/db/migrations/0001_core.sql', 'create table a (id text primary key);\n');
  const c0 = commit('the running build');
  write('server/features/notes/migrations/0001_notes.sql', 'create table notes (id text primary key);\n');
  const c1 = commit('adds notes <b>bold</b>');
  git('checkout', '-q', '-b', 'side');
  write('README.md', 'side\n');
  const side = commit('not on main');
  git('checkout', '-q', 'main');
  write('server/core/db/migrations/0001_core.sql', 'create table a (id text primary key, extra text);\n');
  const c2 = commit('edits an applied migration');
  return { repo, c0, c1, c2, side };
}

export interface World {
  readonly dir: string;
  readonly target: FakeSelfTarget;
  readonly git: Canonical;
  readonly clearanceFile: string;
  readonly env: (build: string) => NodeJS.ProcessEnv;
}

/** A fresh world; `cleanup` collects what closes it. `extra` goes into every launch's environment. */
export async function freshWorld(
  cleanup: (() => Promise<void>)[],
  extra: Readonly<Record<string, string>> = {},
): Promise<World> {
  const dir = await mkdtemp(join(tmpdir(), 'local-self-'));
  const git = canonicalRepo(dir);
  const target = await startFakeSelfTarget(buildIdOf(git.c0));
  cleanup.push(async () => {
    await target.close();
    await rm(dir, { recursive: true, force: true });
  });
  const token = launcherEnv(dir)['LOCAL_TOKEN'] ?? '';
  return {
    dir,
    target,
    git,
    clearanceFile: join(dir, 'self-update-clearance.json'),
    // Its stand-in vendor answers turns, not a reviewer, a critic or a plan gate: the old defaults (`tierA`).
    env: (build) => launcherEnv(dir, { CUCK_BUILD_ID: build, LOCAL_TOKEN: token, CUCK_QUALITY_ARM: 'tierA', ...extra }),
  };
}

export async function request(engine: Engine, sessionId: string, version: string, schemaSql?: string): Promise<Line> {
  const id = randomUUID();
  engine.send({
    op: 'request',
    id,
    sessionId,
    targetId: SELF_TARGET,
    version,
    why: 'ship it',
    ...(schemaSql === undefined ? {} : { schemaSql }),
  });
  return (await engine.line((l) => l['id'] === id))['answer'] as Line;
}

export async function held(engine: Engine): Promise<boolean> {
  const id = randomUUID();
  engine.send({ op: 'held', id });
  return (await engine.line((l) => l['id'] === id))['held'] === true;
}

export async function boundary(engine: Engine, sessionId: string): Promise<string[]> {
  const id = randomUUID();
  engine.send({ op: 'boundary', id, sessionId });
  return (await engine.line((l) => l['id'] === id))['texts'] as string[];
}

export async function deployCards(engine: Engine): Promise<ApprovalRequest[]> {
  const page = (await engine.call('GET', '/v1/approvals?limit=50&state=all')).json as CursorPage<ApprovalRequest>;
  return page.data.filter((a) => a.tool === 'request_deploy');
}

/** The card a session's request filed (whatever its state: a mutant's policy may have answered it). */
export async function cardFor(engine: Engine, to: string, sessionId: string | null): Promise<ApprovalRequest> {
  for (let i = 0; i < 100; i += 1) {
    const card = (await deployCards(engine)).find(
      (a) => a.title.includes(to) && (sessionId === null || a.requester.id === `session:${sessionId}`),
    );
    if (card !== undefined) return card;
    await sleep(100);
  }
  throw new Error(`no deploy card for ${to}`);
}

export const answer = (engine: Engine, card: ApprovalRequest, actionId: 'approve' | 'reject') =>
  engine.call('POST', `/v1/approvals/${card.id}/decision`, { actionId, argsHash: card.argsHash }, { press: true });

/** The same press without the person's press key: what a session's own Bash, holding the launch token, can send. */
export const answerAsScript = (engine: Engine, card: ApprovalRequest, actionId: 'approve' | 'reject') =>
  engine.call('POST', `/v1/approvals/${card.id}/decision`, { actionId, argsHash: card.argsHash });

export const noticeWith = (engine: Engine, sessionId: string, text: RegExp, ms = 30_000) =>
  engine.line((l) => {
    const n = l['notice'] as Line | undefined;
    return n?.['sessionId'] === sessionId && typeof n['text'] === 'string' && text.test(n['text']);
  }, ms);

export async function jobs(w: World): Promise<JobRecord[]> {
  return (await new RunnerClient({ baseUrl: w.target.apiUrl, clientId: 'app', secret: w.target.hubSecret }).call(
    'GET',
    '/v1/jobs?limit=50',
  )) as JobRecord[];
}

export async function settle(engine: Engine, w: World, requireCode = false): Promise<void> {
  const put = await engine.call('PUT', '/v1/deploys/settings', {
    runner: { url: w.target.apiUrl, clientId: 'app', secretFile: w.target.secretFile },
    targets: [],
    self: {
      targetId: SELF_TARGET,
      name: 'This Cuck Code',
      repo: w.git.repo,
      branch: 'main',
      clearanceFile: w.clearanceFile,
      requireCode,
      buildHost: 'the proof machine',
      buildCaps: '2 CPUs, 8 GiB',
    },
  });
  expect(put.status, JSON.stringify(put.json)).toBe(200);
}

/** Installs a self-update proof result that clears (every leg, control and mutant passed). */
export function clear(w: World): void {
  const outcomes = REQUIRED_OUTCOMES.map((id) => ({ id, passed: true }));
  writeFileSync(
    w.clearanceFile,
    JSON.stringify({ verify: SELF_UPDATE_VERIFY, run: 'proof-run', passedAt: new Date().toISOString(), outcomes }),
  );
}
