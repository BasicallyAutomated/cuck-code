/**
 * Project backups in LOCAL mode (SQLite, the app's one person, L.7), against the real routes and real git: the same
 * nightly bundle, restore check and retention as ./verify-backups.test.ts, written to a folder on this disk
 * (<PROJECTS_ROOT>/backups), and the settings are the person's own (no server admin in local mode).
 *
 *  1. A nightly run writes one bundle per project with commits; an empty project is skipped and a broken one fails
 *     without stopping the others.
 *  2. A clone from the bundle reproduces every ref (an independent clone), and the run's restore check says match.
 *  3. NEGATIVE CONTROL: a project changed after its bundle is reported `drifted` by the restore check.
 *  4. The settings: read and changed by the person; retention keeps a live project's newest bundle.
 *  5. The nightly job runs through the jobs port once a night.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeBackupSettings, CodeProject, CodeProjectBackup } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { refsOf } from './git.ts';
import { scheduleNightly } from './module.ts';
import { backupsDb } from './repo.ts';
import { backupsRoot, runNightly } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const DAY_MS = 86_400_000;
const GIT_ENV = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: '/nonexistent',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'safe.directory=*', ...args], { cwd, env: GIT_ENV, encoding: 'utf8' });

describe('project backups (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const projects: Record<'one' | 'broken' | 'empty', CodeProject> = {} as never;
  const dirs: Record<string, string> = {};

  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
  const bundlesOf = async (projectId: string) =>
    (await readdir(path.join(root, 'backups', projectId)).catch(() => [] as string[]))
      .filter((n) => n.endsWith('.bundle'))
      .sort();

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-backups-local-'));
    t = await testServer({ PROJECTS_ROOT: root, LOCAL_TOKEN: TOKEN });
    for (const [name, kind] of [
      ['one', 'sample'],
      ['broken', 'sample'],
      ['empty', 'empty'],
    ] as const) {
      const response = await call('POST', '/v1/code/projects', { name, source: { kind } });
      expect(response.statusCode, response.body).toBe(200);
      const project = response.json<CodeProject>();
      projects[name] = project;
      dirs[project.id] = (await folderOfProject(t.built.services, project.id)) ?? '';
    }
    // An empty project is a repository from the start now: take its .git away to keep a folder that is not one.
    await rm(path.join(dirs[projects.empty.id] ?? '', '.git'), { recursive: true, force: true });
    const one = dirs[projects.one.id] ?? '';
    git(one, 'tag', 'v1');
    git(one, 'update-ref', 'refs/cuck/checkpoints/s1/1', 'HEAD');
    const objects = path.join(dirs[projects.broken.id] ?? '', '.git', 'objects');
    for (const folder of await readdir(objects)) {
      if (!/^[0-9a-f]{2}$/.test(folder)) continue;
      for (const file of await readdir(path.join(objects, folder))) {
        const target = path.join(objects, folder, file);
        await chmod(target, 0o644);
        await writeFile(target, 'not a git object');
      }
    }
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  }, 60_000);

  it('1. a nightly run writes a bundle per project to the local folder; failures and skips are reported', async () => {
    const night = await runNightly(t.built.services);
    expect(night.ran).toBe(true);
    expect(Object.fromEntries(night.outcomes.map((o) => [o.projectId, o.state]))).toEqual({
      [projects.one.id]: 'ok',
      [projects.broken.id]: 'failed',
      [projects.empty.id]: 'skipped',
    });
    expect(await backupsRoot(t.built.services)).toBe(path.join(root, 'backups'));
    expect(await bundlesOf(projects.one.id)).toHaveLength(1);
    expect(await bundlesOf(projects.broken.id)).toHaveLength(0);
    const broken = (await call('GET', `/v1/code/projects/${projects.broken.id}/backup`)).json<CodeProjectBackup>();
    expect(broken).toMatchObject({ state: 'failed', bundles: [] });
    const empty = (await call('GET', `/v1/code/projects/${projects.empty.id}/backup`)).json<CodeProjectBackup>();
    expect(empty).toMatchObject({ state: 'skipped', detail: 'not a git repository' });
    expect((await runNightly(t.built.services)).ran).toBe(false);
  }, 120_000);

  it('2. a clone from the bundle reproduces every ref; the restore check says match', async () => {
    const [file] = await bundlesOf(projects.one.id);
    const bundle = path.join(root, 'backups', projects.one.id, file ?? '');
    const scratch = await mkdtemp(path.join(tmpdir(), 'cc-backups-local-clone-'));
    try {
      execFileSync('git', ['clone', '-q', '--mirror', bundle, path.join(scratch, 'r.git')], { env: GIT_ENV });
      const current = await refsOf(dirs[projects.one.id] ?? '');
      expect(await refsOf(path.join(scratch, 'r.git'))).toEqual(current);
      expect([...current.keys()]).toEqual(expect.arrayContaining(['refs/tags/v1', 'refs/cuck/checkpoints/s1/1']));
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    const status = (await call('GET', `/v1/code/projects/${projects.one.id}/backup`)).json<CodeProjectBackup>();
    expect(status).toMatchObject({ state: 'ok', restoreCheck: { result: 'match' } });
    const checked = await call('POST', `/v1/code/projects/${projects.one.id}/backup/check`);
    expect(checked.statusCode, checked.body).toBe(200);
    expect(checked.json<CodeProjectBackup>().restoreCheck.result).toBe('match');
  }, 60_000);

  it('3. NEGATIVE CONTROL: a project changed after its bundle is reported drifted', async () => {
    const dir = dirs[projects.one.id] ?? '';
    await writeFile(path.join(dir, 'CHANGED.md'), 'after the bundle\n');
    git(dir, 'add', 'CHANGED.md');
    git(dir, 'commit', '-qm', 'after the bundle');
    const result = (await call('POST', `/v1/code/projects/${projects.one.id}/backup/check`)).json<CodeProjectBackup>();
    expect(result.restoreCheck.result).toBe('drifted');
    expect(result.restoreCheck.detail).toMatch(/refs\/heads\//);
  }, 60_000);

  it('4. the settings are the person’s, and retention keeps a live project’s newest bundle', async () => {
    const read = await call('GET', '/v1/code/backups/settings');
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json<CodeBackupSettings>()).toMatchObject({
      retentionDays: 30,
      lastRun: { projects: 3, ok: 1, failed: 1, skipped: 1 },
    });
    const saved = await call('PUT', '/v1/code/backups/settings', { retentionDays: 1 });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json<CodeBackupSettings>().retentionDays).toBe(1);
    t.advance(3 * DAY_MS);
    const night = await runNightly(t.built.services);
    expect(night.ran).toBe(true);
    // Night 3's bundle is kept (the newest); night 0's is older than a day and goes.
    expect(night.pruned.filter((name) => name.startsWith(projects.one.id))).toHaveLength(1);
    expect(await bundlesOf(projects.one.id)).toHaveLength(1);
  }, 120_000);

  it('5. the nightly job is scheduled after the hour and runs through the jobs port once', async () => {
    const now = t.now();
    t.advance(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 4, 0, 0) - now.getTime());
    expect(await scheduleNightly(t.built.services)).toBe(true);
    expect(await t.runJobs()).toBeGreaterThan(0);
    const run = await backupsDb(t.handle.db)
      .selectFrom('code_backup_runs')
      .select('finished_at')
      .where('run_date', '=', t.now().toISOString().slice(0, 10))
      .executeTakeFirst();
    expect(run?.finished_at).not.toBeNull();
    expect(await scheduleNightly(t.built.services)).toBe(false);
  }, 60_000);
});
