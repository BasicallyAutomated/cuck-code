/**
 * Claude Code's Ultrareview on a Claude Code session (2026-11-28), through the real server, its routes and the
 * scripted stand-in `claude` (../engines/testing/stand-in-claude.ts: its `ultrareview` never reaches a cloud), no
 * vendor key and no billed run:
 *
 *  1. a start answers `running` at once; the review ends `done` and its bugs.json reads as findings (two shapes of
 *     finding); the CLI got exactly `ultrareview <target> --json --trust-workspace --no-post --timeout 45` as separate
 *     arguments with no shell, in the project's folder, signed in as the session's Claude account only;
 *  2. refused: a session not on Claude Code, a turn running, a review already running, a target that is not a PR
 *     number or a strict ref (by the route's schema AND by the service itself), and nothing is launched for any of them;
 *  3. a CLI that fails says why (its exit code, the reason, its stderr tail);
 *  4. a restart marks a review still running failed ("the server restarted"), and the old run cannot overwrite it;
 *  5. deleting the session (its row) or the project stops the CLI.
 *
 * Negative controls (./verify-ultrareview-mutants.sh): the CLI spawned through a shell string, the running-review check
 * skipped, the turn check skipped, the service's own target check skipped, the restart sweep skipped, the deleted-
 * session watch skipped. Each makes this file fail.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawn, type SpawnOptions } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, CodeUltrareview, GetCodeUltrareviewResult } from '../../../src/api/contract/index.ts';
import { buildApp } from '../../core/app.ts';
import { LOCAL_MODULES } from '../index.ts';
import { localPrincipal } from '../auth/local.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { liveTurnsOf } from './live.ts';
import { ownerOf, sessionFor } from './service.ts';
import {
  releaseProjectUltrareviews,
  setUltrareviewSeams,
  startUltrareview,
  ultrareviewRunning,
  ultrareviewTarget,
} from './ultrareview.ts';

interface Started {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly pid: number;
  readonly variables: readonly string[];
  readonly configDir: string | null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Ultrareview on a Claude Code session', () => {
  let world: World;
  let bin = '';
  let claude = '';
  let xConfig = '';
  /** Every spawn of the review CLI, as the service called it. */
  const spawns: { command: string; args: readonly string[]; options: SpawnOptions }[] = [];

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the answer's shape
  const http = <T>(method: string, url: string, body?: unknown) => world.http<T>(world.alice, method, url, body);
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const res = await http<T>(method, url, body);
    if (res.status !== 200) throw new Error(`${method} ${url}: ${String(res.status)} ${res.raw}`);
    return res.json;
  };
  const started = (): Started[] =>
    existsSync(join(xConfig, 'ultrareviews.jsonl'))
      ? readFileSync(join(xConfig, 'ultrareviews.jsonl'), 'utf8')
          .trim()
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as Started)
      : [];
  const plan = (value: Readonly<Record<string, unknown>> | null): void => {
    const file = join(xConfig, 'ultrareview-plan.json');
    if (value === null) {
      if (existsSync(file)) unlinkSync(file);
    } else writeFileSync(file, JSON.stringify(value));
  };
  const newSession = async (claudeCode = true): Promise<CodeSession> => {
    const session = await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, {
      toolHost: 'server',
    });
    if (claudeCode) await ok('PATCH', `/v1/code/sessions/${session.id}/runs-on`, { peer: null, claudeCode: true });
    return session;
  };
  const latest = async (sessionId: string): Promise<CodeUltrareview | null> =>
    (await ok<GetCodeUltrareviewResult>('GET', `/v1/code/sessions/${sessionId}/ultrareview`)).review;
  const settled = async (sessionId: string): Promise<CodeUltrareview> => {
    for (let at = 0; at < 200; at += 1) {
      const review = await latest(sessionId);
      if (review !== null && review.state !== 'running') return review;
      await sleep(50);
    }
    throw new Error('the review did not end');
  };
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'ultrareview-bin-')));
    claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    xConfig = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
    setUltrareviewSeams(world.t.built.services, {
      spawn: (command, args, options) => {
        spawns.push({ command, args, options });
        return spawn(command, [...args], options);
      },
      watchMs: 100,
    });
  }, 120_000);
  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('1: starts at once, ends done with its findings; the CLI got its arguments one by one, no shell', async () => {
    plan(null);
    const session = await newSession();
    const before = spawns.length;
    const start = await ok<CodeUltrareview>('POST', `/v1/code/sessions/${session.id}/ultrareview`, {
      target: 'origin/main',
    });
    expect(start.state).toBe('running');
    expect(start.target).toBe('origin/main');
    const review = await settled(session.id);
    expect(review.state, JSON.stringify(review)).toBe('done');
    expect(review.exitCode).toBe(0);
    expect(review.error).toBeNull();
    expect(review.findingsTotal).toBe(2);
    expect(review.findings).toEqual([
      {
        file: 'src/math.ts',
        line: 12,
        severity: 'high',
        title: 'divide() returns Infinity for a zero divisor',
        description: 'The guard compares with the string "0", so a numeric 0 passes through.',
      },
      {
        file: 'src/util.ts',
        line: 7,
        severity: null,
        title: 'An off-by-one in the loop bound',
        description: 'It skips the last item.',
      },
    ]);
    // The spawn the service made: the binary itself, the target as ONE argument, no shell.
    const call = spawns.slice(before);
    expect(call).toHaveLength(1);
    expect(call[0]?.command).toBe(claude);
    expect(call[0]?.args).toEqual([
      'ultrareview',
      'origin/main',
      '--json',
      '--trust-workspace',
      '--no-post',
      '--timeout',
      '45',
    ]);
    expect(call[0]?.options.shell ?? false).toBe(false);
    expect(call[0]?.options.stdio).toEqual(['ignore', 'pipe', 'pipe']);
    // What the CLI saw: those arguments, the project's folder, the account's own config folder and no other credential.
    const seen = started().at(-1);
    expect(seen?.argv).toEqual(['origin/main', '--json', '--trust-workspace', '--no-post', '--timeout', '45']);
    expect(seen?.configDir).toBe(xConfig);
    expect(realpathSync(seen?.cwd ?? '/').startsWith(realpathSync(world.projectsRoot))).toBe(true);
    for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'DATABASE_URL', 'SERVER_SECRET'])
      expect(seen?.variables).not.toContain(name);
    expect(seen?.variables).toContain('CLAUDE_CONFIG_DIR');
    // No target: the branch against its default branch (nothing before `--json`).
    await ok<CodeUltrareview>('POST', `/v1/code/sessions/${session.id}/ultrareview`, {});
    await settled(session.id);
    expect(started().at(-1)?.argv[0]).toBe('--json');
    // A PR by number.
    await ok<CodeUltrareview>('POST', `/v1/code/sessions/${session.id}/ultrareview`, { target: '1234' });
    expect((await settled(session.id)).target).toBe('1234');
    expect(started().at(-1)?.argv[0]).toBe('1234');
  }, 60_000);

  it('2: refused off Claude Code, while a turn runs, while a review runs, and for a target that is not one', async () => {
    plan(null);
    const services = world.t.built.services;
    const count = started().length;
    // Not on Claude Code (the app's agent answers it).
    const agent = await newSession(false);
    const offClaude = await http<{ error: { message: string } }>(
      'POST',
      `/v1/code/sessions/${agent.id}/ultrareview`,
      {},
    );
    expect(offClaude.status).toBe(400);
    expect(offClaude.json.error.message).toMatch(/Claude Code/);
    // A turn running.
    const session = await newSession();
    const principal = await localPrincipal(world.t.handle.db, new Date());
    liveTurnsOf(services).open('ultrareview-turn', session.id, ownerOf(principal));
    const turning = await http<{ error: { message: string } }>(
      'POST',
      `/v1/code/sessions/${session.id}/ultrareview`,
      {},
    );
    expect(turning.status).toBe(409);
    expect(turning.json.error.message).toMatch(/answering/);
    liveTurnsOf(services).end('ultrareview-turn');
    // Targets that are not a PR number or a strict ref: the route's schema refuses them.
    for (const target of [
      'origin/main;touch /tmp/x',
      '--help',
      '$(id)',
      'a b',
      '../up',
      'main..dev',
      'x.lock',
      '-1',
      '0',
    ])
      expect((await http('POST', `/v1/code/sessions/${session.id}/ultrareview`, { target })).status, target).toBe(400);
    // …and so does the service itself, behind the schema.
    expect(() => ultrareviewTarget('origin/main;touch x')).toThrow();
    const direct = await sessionFor(services, principal, session.id);
    await expect(startUltrareview(services, principal, direct, { target: '--post' })).rejects.toThrow(/target/);
    await expect(startUltrareview(services, principal, direct, { target: 'a`id`' })).rejects.toThrow(/target/);
    expect(started()).toHaveLength(count);
    // A review already running: a second start is refused, one review is launched.
    plan({ holdMs: 1500 });
    await ok('POST', `/v1/code/sessions/${session.id}/ultrareview`, {});
    const again = await http<{ error: { message: string } }>('POST', `/v1/code/sessions/${session.id}/ultrareview`, {});
    expect(again.status).toBe(409);
    expect(again.json.error.message).toMatch(/already running/);
    expect((await settled(session.id)).state).toBe('done');
    expect(started()).toHaveLength(count + 1);
    plan(null);
  }, 60_000);

  it('3: a failed review says why, with its exit code and stderr', async () => {
    plan({ exit: 1, stderr: 'Error: Workspace not trusted\n', stdout: '' });
    const session = await newSession();
    await ok('POST', `/v1/code/sessions/${session.id}/ultrareview`, {});
    const review = await settled(session.id);
    expect(review.state).toBe('failed');
    expect(review.exitCode).toBe(1);
    expect(review.error).toMatch(/did not trust/);
    expect(review.stderrTail).toContain('Workspace not trusted');
    expect(review.findings).toBeNull();
    plan(null);
  }, 60_000);

  it('4: a restart marks a review still running failed; the old run does not overwrite it', async () => {
    plan({ holdMs: 2000 });
    const session = await newSession();
    await ok('POST', `/v1/code/sessions/${session.id}/ultrareview`, {});
    // The next start of the app (over the same database): what this one left running is failed.
    const next = buildApp({
      config: world.t.config,
      database: world.t.handle,
      modules: LOCAL_MODULES,
      now: () => new Date(),
    });
    await next.app.ready();
    const res = await next.app.inject({ method: 'GET', url: `/v1/code/sessions/${session.id}/ultrareview` });
    await next.app.close();
    const review = res.json<GetCodeUltrareviewResult>().review;
    expect(review?.state).toBe('failed');
    expect(review?.error).toMatch(/restarted/);
    // The cut-off run ends later; the row stays as the restart left it.
    for (let at = 0; at < 100 && ultrareviewRunning(world.t.built.services, session.id); at += 1) await sleep(50);
    expect((await latest(session.id))?.error).toMatch(/restarted/);
    plan(null);
  }, 60_000);

  it('5: deleting the session, or its project, stops the CLI', async () => {
    plan({ holdMs: 30_000 });
    const services = world.t.built.services;
    const stopped = join(xConfig, 'ultrareview-stopped');
    // The session's row goes (as a project's delete takes it): the watch stops the run.
    const doomed = await newSession();
    const before = started().length;
    await ok('POST', `/v1/code/sessions/${doomed.id}/ultrareview`, {});
    for (let at = 0; at < 100 && started().length === before; at += 1) await sleep(50);
    const first = started().at(-1);
    expect(first === undefined ? false : alive(first.pid)).toBe(true);
    await world.t.handle.db
      .$extendTables<{ agent_sessions: { id: string } }>()
      .deleteFrom('agent_sessions')
      .where('id', '=', doomed.id)
      .execute();
    for (let at = 0; at < 100 && ultrareviewRunning(services, doomed.id); at += 1) await sleep(50);
    expect(ultrareviewRunning(services, doomed.id)).toBe(false);
    expect(existsSync(stopped)).toBe(true);
    unlinkSync(stopped);
    // The project's release stops its sessions' reviews at once.
    const session = await newSession();
    const second = started().length;
    await ok('POST', `/v1/code/sessions/${session.id}/ultrareview`, {});
    for (let at = 0; at < 100 && started().length === second; at += 1) await sleep(50);
    expect(releaseProjectUltrareviews(services, world.projects.p1)).toEqual({
      kind: 'removed',
      module: 'sessions',
      removed: { ultrareviews: 1 },
    });
    const review = await settled(session.id);
    expect(review.state).toBe('failed');
    expect(review.error).toMatch(/project was deleted/);
    expect(existsSync(stopped)).toBe(true);
    plan(null);
  }, 60_000);
});
