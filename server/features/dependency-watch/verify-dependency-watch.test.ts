/**
 * A5.12 proof through the REGISTERED modules: the app built with LOCAL_MODULES on SQLite (the one person), real git
 * repositories in a temp folder (the sample project, with a lockfile and a test committed), the project's definition
 * of done checked by REAL background test jobs (A2.22) on the upgrade branch's lane tree, and the watch run by its
 * per-project schedule (A5.5) through the real work queue. Only the advisory and release feeds are local fakes (the
 * real advisory host is never called).
 *
 *   W  switched on, the watch is a `dependency_watch` schedule; its slot fires and the queue runs the watch: a planted
 *      vulnerable version (fake-lib 2.4.0, fixed in 2.4.1) gives a real branch `deps/upgrade-…` whose lockfile and
 *      manifest say 2.4.1 (the default branch still 2.4.0), whose test job passes, and which is OFFERED (with its
 *      notification); a second run never opens the same set again
 *   H  where the upgrade breaks the project's test, the branch is made and its test job FAILS: the offer is held with
 *      the reason and never offered (no notification)
 *
 * Mutant, caught: `offered-early` (the gate offers what the definition of done refused).
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DoneTask } from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { AppNotification, CodeDependencyWatch, CodeProject, CursorPage } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { LOCAL_MODULES } from '../index.ts';
import { configureSchedules } from '../schedules/state.ts';
import { tickSchedulesNow } from '../schedules/tick.ts';
import { workQueueOf } from '../work-queue/state.ts';
import type { Vulnerability } from './feeds.ts';
import { configureDependencyWatch } from './state.ts';

const TOKEN = randomBytes(24).toString('hex');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const planted: Vulnerability = {
  id: 'PLANTED-0001',
  summary: 'a planted advisory on a fake package',
  affected: [
    {
      package: { name: 'fake-lib', ecosystem: 'npm' },
      ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '2.4.1' }] }],
    },
  ],
};

const lockfile = JSON.stringify(
  {
    name: 'tiny-math',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': { name: 'tiny-math', dependencies: { 'fake-lib': '^2.4.0' } },
      'node_modules/fake-lib': {
        version: '2.4.0',
        resolved: 'https://registry.npmjs.org/fake-lib/-/fake-lib-2.4.0.tgz',
        integrity: 'sha512-planted',
      },
    },
  },
  null,
  2,
);
const manifest = JSON.stringify({ name: 'tiny-math', private: true, dependencies: { 'fake-lib': '^2.4.0' } }, null, 2);
/** Passes once the lockfile has the fix (fails on the default branch). */
const FIXED_TEST = [
  "import assert from 'node:assert/strict';",
  "import { readFileSync } from 'node:fs';",
  "import { it } from 'node:test';",
  "it('fake-lib is not the vulnerable version', () => {",
  "  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));",
  "  assert.notEqual(lock.packages['node_modules/fake-lib'].version, '2.4.0');",
  '});',
  '',
].join('\n');
/** Fails on any change of fake-lib: the upgrade breaks this project. */
const PINNED_TEST = FIXED_TEST.replace('assert.notEqual', 'assert.equal').replace(
  'is not the vulnerable version',
  'stays at the version this code was written against',
);

const git = (dir: string, args: readonly string[]): string =>
  execFileSync('git', ['-c', 'user.name=Proof', '-c', 'user.email=proof@example.invalid', ...args], {
    cwd: dir,
    encoding: 'utf8',
  }).trim();

describe('verify-dependency-watch (the registered modules, local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let feedCalls = 0;

  const call = async <T>(method: string, url: string, body?: unknown, status = 200): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  };
  const drain = async (projectId: string) => {
    const state = workQueueOf(t.built.services);
    for (let round = 0; round < 600; round += 1) {
      await state.runner?.tick();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const busy = await state.queue.list({ projectId, states: ['queued', 'resumed', 'running'], limit: 10 });
      if (busy.length === 0) return;
    }
    throw new Error('the queue did not drain');
  };

  /** A sample project with the lockfile, the manifest and `test` committed, the test as its definition of done. */
  async function project(name: string, test: string): Promise<{ id: string; dir: string }> {
    const made = await call<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'sample' } });
    const principal = await localPrincipal(t.handle.db, t.now());
    const open = await openForCode(t.handle.db, t.built.services, principal, made.id, 'read');
    await writeFile(path.join(open.dir, 'package-lock.json'), `${lockfile}\n`);
    await writeFile(path.join(open.dir, 'package.json'), `${manifest}\n`);
    await writeFile(path.join(open.dir, 'deps.test.mjs'), test);
    git(open.dir, ['add', '-A']);
    git(open.dir, ['commit', '--quiet', '--no-verify', '-m', 'chore: lock fake-lib']);
    await call('PATCH', `/v1/code/projects/${made.id}`, {
      settings: { testCommand: 'node --test --test-reporter=tap deps.test.mjs' },
    });
    await call('PUT', `/v1/code/projects/${made.id}/done`, {
      checks: [{ kind: 'tests', id: 'unit', command: null, filter: null }],
      required: ['unit'],
      mutation: { enabled: false, maxMutants: 1, timeoutMs: 1_000 },
      baseVersion: null,
    });
    return { id: made.id, dir: open.dir };
  }
  const offersOf = (projectId: string) =>
    call<CodeDependencyWatch>('GET', `/v1/code/projects/${projectId}/dependency-watch`);
  const upgradeNotes = async () =>
    (await call<CursorPage<AppNotification>>('GET', '/v1/notifications?limit=100')).data.filter(
      (note) => note.title === 'Dependency upgrade ready',
    );

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-verify-deps-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, LOCAL_SANDBOX: 'off' }, LOCAL_MODULES);
    configureSchedules(t.built.services, { tickMs: DAY });
    configureDependencyWatch(t.built.services, {
      advisories: {
        query: (packages) => {
          feedCalls += 1;
          const hit = packages.some((p) => p.name === 'fake-lib' && p.version === '2.4.0');
          return Promise.resolve(new Map(hit ? [['fake-lib@2.4.0', [planted]]] : []));
        },
      },
      releases: { latest: () => Promise.resolve(null) },
    });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('W: the schedule runs the watch: a real upgrade branch, a passing test job, an offer; never twice', async () => {
    const { id, dir } = await project('Watched', FIXED_TEST);
    const on = await call<CodeDependencyWatch>('PUT', `/v1/code/projects/${id}/dependency-watch`, {
      on: true,
      cron: '0 6 * * *',
    });
    expect(on.scheduleId).not.toBeNull();
    // To 06:00:30 the next morning: the watch's slot.
    const now = t.now().getTime();
    const sixAm = Math.floor(now / DAY) * DAY + 6 * HOUR;
    t.advance((sixAm > now ? sixAm : sixAm + DAY) - now + 30_000);
    const queued = await tickSchedulesNow(t.built.services);
    expect(queued.filter((run) => run.projectId === id).length).toBe(1);
    await drain(id);
    const watch = await offersOf(id);
    expect(watch.offers.length, JSON.stringify(watch)).toBe(1);
    const offer = watch.offers[0];
    expect(offer?.state).toBe('offered');
    expect(offer?.changes).toEqual([
      { name: 'fake-lib', from: '2.4.0', to: '2.4.1', reason: 'advisory', advisories: ['PLANTED-0001'] },
    ]);
    expect(offer?.definitionVersion).toBe(1);
    const branch = offer?.branch ?? '';
    expect(branch).toMatch(/^deps\/upgrade-[0-9a-f]{10}$/);
    // The branch is real: its lockfile and manifest have the fix, the default branch does not.
    const upgraded = JSON.parse(git(dir, ['show', `${branch}:package-lock.json`])) as {
      packages: Record<string, { version: string; resolved?: string }>;
    };
    expect(upgraded.packages['node_modules/fake-lib']).toEqual({ version: '2.4.1' });
    const bumped = JSON.parse(git(dir, ['show', `${branch}:package.json`])) as {
      dependencies: Record<string, string>;
    };
    expect(bumped.dependencies['fake-lib']).toBe('^2.4.1');
    expect(git(dir, ['show', 'main:package-lock.json'])).toContain('"version": "2.4.0"');
    expect(git(dir, ['log', '-1', '--format=%s', branch])).toBe('chore(deps): upgrade fake-lib');
    expect((await upgradeNotes()).length).toBe(1);
    // The test job really ran on that branch: the default branch's tree fails the same test.
    expect(() => execFileSync('node', ['--test', 'deps.test.mjs'], { cwd: dir, stdio: 'pipe' })).toThrow();
    // A second run does not open the same set again.
    await call<CodeDependencyWatch>('POST', `/v1/code/projects/${id}/dependency-watch/run`);
    expect((await offersOf(id)).offers.length).toBe(1);
    expect(feedCalls).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it('H: a branch that fails the definition of done is held with the reason, never offered', async () => {
    const before = (await upgradeNotes()).length;
    const { id, dir } = await project('Pinned', PINNED_TEST);
    const watch = await call<CodeDependencyWatch>('POST', `/v1/code/projects/${id}/dependency-watch/run`);
    expect(watch.offers.map((offer) => offer.state)).toEqual(['held']);
    // The reason is the test job's own count on the branch's snapshot (a test that ran and failed, not an error).
    expect(watch.offers[0]?.message ?? '').toMatch(/^Not done[\s\S]*1 of 1 failed on [0-9a-f]{7}/);
    expect(git(dir, ['branch', '--list', watch.offers[0]?.branch ?? ''])).not.toBe('');
    expect((await upgradeNotes()).length, 'no notification for a held branch').toBe(before);
  }, 120_000);

  it('mutant offered-early: offering what the definition of done refused is caught', async () => {
    const { id } = await project('Mutant', PINNED_TEST);
    configureDependencyWatch(t.built.services, {
      decide: {
        gate: async (verifier, task: DoneTask, signal) => ({
          state: 'done',
          verdict: await verifier.verify(task, signal),
        }),
      },
    });
    try {
      const watch = await call<CodeDependencyWatch>('POST', `/v1/code/projects/${id}/dependency-watch/run`);
      expect(
        watch.offers.map((offer) => offer.state),
        'the mutant offers a failing branch',
      ).toEqual(['offered']);
    } finally {
      configureDependencyWatch(t.built.services, { decide: {} });
    }
  }, 120_000);
});
