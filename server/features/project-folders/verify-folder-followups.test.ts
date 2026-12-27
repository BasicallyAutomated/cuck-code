/**
 * L.14 / A1.21 follow-ups (cc378), on the real app (every local module, SQLite):
 *
 *  1. An import made while another project's session answers lands at `<root>/<readable name>` at once.
 *  2. "Rename folder" moves the folder and its stored setting together (the board answers the new one), and is refused
 *     while a session of the project answers; the files stay, nothing is deleted.
 *  3. A project linked while a session answers stays where it is; the moment nothing answers, `settleLinkedFolders`
 *     moves it under `AutoHUB/` (and a second call finds nothing to do).
 *  4. A backup reads a project whose folder is NOT the default one: the bundle holds the commits of the folder the
 *     setting names (mutant: the backup reading the default folder is caught by this test, see the lane report).
 *
 * Negative controls: refusals leave the folder and setting untouched; a project linked mid-session is not moved by the
 * link itself.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeImportJob, CodeProject, CodeSession, ProjectFolderBoard } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { runNightly } from '../backups/service.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import { projectsRoot } from '../storage/module.ts';
import { folderOfProject, folderSettings } from './folder.ts';
import { moveLinkedProject, settleLinkedFolders } from './move.ts';

const TOKEN = 'cc378-token-0123456789abcdef0123456789';
const GIT_ENV = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: '/nonexistent',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

let t: TestServer;
let work: string;
let root: string;
let serverRoot: string;

const call = (method: string, url: string, body?: unknown) =>
  t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
const create = async (name: string): Promise<CodeProject> => {
  const made = await call('POST', '/v1/code/projects', { name, source: { kind: 'empty' } });
  expect(made.statusCode, made.body).toBe(200);
  return made.json<CodeProject>();
};
const folderOf = async (id: string): Promise<string | null> => (await folderSettings(t.handle.db, id)).folder;
/** A session of the project that is answering now (a live turn is open for it). */
const answering = async (projectId: string, turnId: string): Promise<void> => {
  const session = await call('POST', `/v1/code/projects/${projectId}/sessions`, {
    toolHost: 'server',
    permissionMode: 'ask',
  });
  expect(session.statusCode, session.body).toBe(200);
  liveTurnsOf(t.built.services).open(turnId, session.json<CodeSession>().id, {
    userId: LOCAL_USER_ID,
    orgId: LOCAL_ORG_ID,
  });
};
const linkToJob = (projectId: string) =>
  t.handle.db
    .$extendTables<{ app_link_project_jobs: Record<string, unknown> }>()
    .insertInto('app_link_project_jobs')
    .values({
      project_id: projectId,
      launch_site_job_id: `job-${projectId.slice(0, 6)}`,
      business_id: 'biz-1',
      linked_by: 'hub',
      linked_at: new Date(),
    })
    .execute();

beforeAll(async () => {
  work = await mkdtemp(path.join(tmpdir(), 'cc378-'));
  serverRoot = path.join(work, 'sources');
  await mkdir(path.join(serverRoot, 'shop'), { recursive: true });
  await writeFile(path.join(serverRoot, 'shop', 'index.ts'), '// shop\n');
  t = await testServer({
    LOCAL_TOKEN: TOKEN,
    PROJECTS_ROOT: path.join(work, 'projects'),
    IMPORT_SERVER_ROOTS: serverRoot,
  });
  root = await projectsRoot(t.built.services);
}, 120_000);

afterAll(async () => {
  await t.close();
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('an import mid-session', () => {
  it('lands in <root>/<readable name> at once, while another project answers', async () => {
    const busy = await create('Busy');
    await answering(busy.id, 'turn-import');
    const started = await call('POST', '/v1/code/imports', {
      projects: [{ name: 'Shop', source: { kind: 'serverPath', path: path.join(serverRoot, 'shop') } }],
    });
    expect(started.statusCode, started.body).toBe(200);
    await t.runJobs();
    const job = (await call('GET', `/v1/code/imports/${started.json<CodeImportJob>().id}`)).json<CodeImportJob>();
    const item = job.items[0];
    expect(item?.phase, JSON.stringify(item?.error)).toBe('done');
    const shop = { id: item?.projectId ?? '' };
    expect(await folderOf(shop.id)).toBe('Shop');
    expect(await readFile(path.join(root, 'Shop', 'index.ts'), 'utf8')).toBe('// shop\n');
    // Not in the layout before L.14.
    expect(existsSync(path.join(root, 'org'))).toBe(false);
    liveTurnsOf(t.built.services).end('turn-import');
  }, 120_000);
});

describe('rename folder', () => {
  it('moves the folder and its setting; refused while a session answers (nothing changes); files stay', async () => {
    const project = await create('Alpha');
    await writeFile(path.join(root, 'Alpha', 'keep.md'), 'kept');
    await answering(project.id, 'turn-rename');
    const refused = await call('POST', `/v1/code/projects/${project.id}/folder/rename`, { name: 'Beta' });
    expect(refused.statusCode).toBe(409);
    expect(await folderOf(project.id)).toBe('Alpha');
    expect(existsSync(path.join(root, 'Alpha', 'keep.md'))).toBe(true);
    liveTurnsOf(t.built.services).end('turn-rename');
    await new Promise((resolve) => setTimeout(resolve, 20));

    const renamed = await call('POST', `/v1/code/projects/${project.id}/folder/rename`, { name: 'Beta' });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json<ProjectFolderBoard>().folder).toBe('Beta');
    expect(await folderOf(project.id)).toBe('Beta');
    expect(await readFile(path.join(root, 'Beta', 'keep.md'), 'utf8')).toBe('kept');
    expect(existsSync(path.join(root, 'Alpha'))).toBe(false);
    expect(await folderOfProject(t.built.services, project.id)).toBe(path.join(root, 'Beta'));
    const board = await call('GET', `/v1/code/projects/${project.id}/folder`);
    expect(board.json<ProjectFolderBoard>().folder).toBe('Beta');

    // A name another project holds is numbered, never shared; the same name is refused.
    const other = await create('Gamma');
    const taken = await call('POST', `/v1/code/projects/${other.id}/folder/rename`, { name: 'beta' });
    expect(taken.statusCode, taken.body).toBe(200);
    expect(await folderOf(other.id)).toBe('beta (2)');
    const same = await call('POST', `/v1/code/projects/${other.id}/folder/rename`, { name: 'BETA (2)' });
    expect(same.statusCode).toBe(409);
  }, 60_000);
});

describe('a link made while a session answers', () => {
  it('stays put, then moves under AutoHUB/ as soon as nothing answers', async () => {
    const project = await create('Hub Job');
    await writeFile(path.join(root, 'Hub Job', 'plan.md'), 'plan');
    await answering(project.id, 'turn-link');
    await linkToJob(project.id);
    expect(await moveLinkedProject(t.built.services, project.id)).toBeNull();
    expect(await settleLinkedFolders(t.built.services)).toBe(0);
    expect(await folderOf(project.id)).toBe('Hub Job');
    liveTurnsOf(t.built.services).end('turn-link');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await settleLinkedFolders(t.built.services)).toBe(1);
    expect(await folderOf(project.id)).toBe('AutoHUB/Hub Job');
    expect(await readFile(path.join(root, 'AutoHUB', 'Hub Job', 'plan.md'), 'utf8')).toBe('plan');
    expect(existsSync(path.join(root, 'Hub Job'))).toBe(false);
    expect(await settleLinkedFolders(t.built.services)).toBe(0);
  }, 60_000);
});

describe('a backup of a project with a non-default folder', () => {
  it('bundles the commits of the folder the setting names', async () => {
    const project = await create('Backed Up');
    const renamed = await call('POST', `/v1/code/projects/${project.id}/folder/rename`, { name: 'Somewhere Else' });
    expect(renamed.statusCode, renamed.body).toBe(200);
    const dir = path.join(root, 'Somewhere Else');
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'safe.directory=*', ...args], {
        cwd: dir,
        env: {
          ...GIT_ENV,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@x',
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@x',
        },
        encoding: 'utf8',
      });
    git('init', '-q');
    await writeFile(path.join(dir, 'a.txt'), 'a');
    git('add', '.');
    git('commit', '-q', '-m', 'first');
    const night = await runNightly(t.built.services);
    const outcome = night.outcomes.find((entry) => entry.projectId === project.id);
    expect(outcome?.state, JSON.stringify(night.outcomes)).toBe('ok');
    const bundles = (await readdir(path.join(root, 'backups', project.id))).filter((name) => name.endsWith('.bundle'));
    expect(bundles).toHaveLength(1);
  }, 60_000);
});
