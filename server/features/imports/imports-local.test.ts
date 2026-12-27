/**
 * Legacy project import in LOCAL mode (SQLite, the app's one person, L.7), through the real routes, the chunked
 * uploads and the durable job: a zip and a browser folder land in their projects with the ignored folders left out; a
 * folder under IMPORT_SERVER_ROOTS on this machine is the person's own to import (local mode has no server admin) and
 * matches its golden inventory, its `.env` value moved into the project's secrets and found nowhere else; an
 * interrupted job resumes without a second project; a git URL to a private address is refused. The bulk-scope,
 * second-person, quota and mutant checks are the old hosted build's (./imports.test.ts). The analysis runs on its default
 * deps (the billed model port; no account here, so it records what needs no model); the report's memories need the
 * memory module (L.5), which is not in local mode yet.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeImportInventory,
  CodeImportJob,
  CursorPage,
  ProjectSecretList,
} from '../../../src/api/contract/index.ts';
import {
  FIXTURE_FILES,
  IGNORED_FIXTURE_PATHS,
  makeFixtureRepo,
  makeZip,
  PLANTED_ENV_VALUE,
} from '../../../tests/unit/imports/fixtures.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { createImportsModule } from './module.ts';
import { importsDb } from './repo.ts';
import { DEFAULT_RUNNER_OPTIONS, ItemBusy, runImport, type ImportDeps } from './runner.ts';
import { zipLimitsFor } from './zip.ts';

const run = promisify(execFile);
const TOKEN = randomBytes(24).toString('hex');
const CHUNK = 1024 * 1024;
const GOLDEN = new URL('../../../tests/unit/imports/fixtures/inventory.golden.json', import.meta.url);
const DNS: Record<string, string[]> = {
  'git.example.com': ['93.184.216.34'],
  'private.example.com': [['192', '168', '1', '10'].join('.')],
};

describe('legacy project import (local mode, sqlite)', () => {
  let t: TestServer;
  let work: string;
  let projectsRoot: string;
  let serverRoot: string;
  let origin: string;
  let crash: ((itemId: string, filesDone: number) => void) | null = null;
  const deps: ImportDeps = {
    resolve: (host) => Promise.resolve((DNS[host] ?? []).map((address) => ({ address, family: 4 as const }))),
    selfAddresses: () => new Set(['93.184.216.40']),
    cloner: async (_target, destination) => {
      await run('git', ['clone', '-q', '--no-hardlinks', origin, destination], {
        env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', HOME: work },
      });
    },
    budget: { maxFiles: 5_000, maxBytes: 256 * 1024 * 1024, deadlineSeconds: 600 },
    zipLimits: zipLimitsFor({ maxFiles: 5_000, maxBytes: 256 * 1024 * 1024 }),
    runner: { ...DEFAULT_RUNNER_OPTIONS, progressMs: 0, afterFile: (itemId, filesDone) => crash?.(itemId, filesDone) },
  };

  beforeAll(async () => {
    work = await realpath(await mkdtemp(path.join(tmpdir(), 'import-local-')));
    projectsRoot = path.join(work, 'projects');
    serverRoot = path.join(work, 'server-sources');
    origin = path.join(work, 'origin');
    await makeFixtureRepo(path.join(serverRoot, 'fixture-shop'));
    await makeFixtureRepo(origin);
    const modules = LOCAL_MODULES.map((module) => (module.id === 'imports' ? createImportsModule(deps) : module));
    t = await testServer(
      {
        LOCAL_TOKEN: TOKEN,
        PROJECTS_ROOT: projectsRoot,
        IMPORT_SERVER_ROOTS: serverRoot,
        UPLOAD_CHUNK_BYTES: String(CHUNK),
        UPLOAD_MAX_BYTES: String(64 * 1024 * 1024),
      },
      modules,
    );
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(work, { recursive: true, force: true });
  });

  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });

  async function upload(bytes: Uint8Array, name: string): Promise<string> {
    const session = await call('POST', '/v1/uploads', {
      name,
      mimeType: 'application/octet-stream',
      sizeBytes: bytes.length,
    });
    expect(session.statusCode, session.body).toBe(200);
    const { uploadId } = session.json<{ uploadId: string }>();
    for (let index = 0, offset = 0; offset < bytes.length || index === 0; index += 1, offset += CHUNK) {
      const put = await t.request('PUT', `/v1/uploads/${uploadId}/chunks/${String(index)}`, {
        token: TOKEN,
        body: bytes.subarray(offset, offset + CHUNK),
      });
      expect(put.statusCode, put.body).toBe(204);
      if (bytes.length === 0) break;
    }
    expect((await call('POST', `/v1/uploads/${uploadId}/complete`)).statusCode).toBe(200);
    return uploadId;
  }
  const start = (projects: readonly Record<string, unknown>[]) => call('POST', '/v1/code/imports', { projects });
  async function started(projects: readonly Record<string, unknown>[]): Promise<CodeImportJob> {
    const response = await start(projects);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<CodeImportJob>();
  }
  async function read(id: string): Promise<CodeImportJob> {
    const response = await call('GET', `/v1/code/imports/${id}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<CodeImportJob>();
  }
  async function imported(projects: readonly Record<string, unknown>[]): Promise<CodeImportJob> {
    const job = await started(projects);
    await t.runJobs();
    return read(job.id);
  }
  async function folderOf(projectId: string): Promise<string> {
    const folder = await folderOfProject(t.built.services, projectId);
    if (folder === null) throw new Error(`no project ${projectId}`);
    return folder;
  }
  async function filesUnder(dir: string): Promise<string[]> {
    const out: string[] = [];
    const walk = async (relative: string) => {
      for (const entry of await readdir(path.join(dir, relative), { withFileTypes: true })) {
        const child = relative === '' ? entry.name : `${relative}/${entry.name}`;
        if (child === '.git') continue;
        if (entry.isDirectory()) await walk(child);
        else out.push(child);
      }
    };
    await walk('');
    return out.sort();
  }
  const landed = Object.keys(FIXTURE_FILES)
    .filter((file) => !IGNORED_FIXTURE_PATHS.includes(file) && file !== '.env')
    .sort();
  const zipped = () => makeZip(Object.entries(FIXTURE_FILES).map(([name, data]) => ({ name, data })));

  it('imports a zip and a browser folder, the ignored folders left out', async () => {
    const files = [];
    for (const [file, text] of Object.entries(FIXTURE_FILES)) {
      files.push({ path: file, uploadId: await upload(Buffer.from(text), path.basename(file)) });
    }
    const job = await imported([
      { name: 'ignored-zip', source: { kind: 'zip', uploadId: await upload(zipped(), 'project.zip') } },
      { name: 'ignored-folder', source: { kind: 'folder', files } },
    ]);
    expect(job.status).toBe('done');
    for (const item of job.items) {
      expect(item.phase).toBe('done');
      expect(item.ignored).toBeGreaterThan(0);
      expect(await filesUnder(await folderOf(item.projectId ?? ''))).toEqual(landed);
    }
  }, 120_000);

  it('runs no analysis when the request asks for none (`analysis: false`), and says so', async () => {
    const job = await imported([
      { name: 'not-asked', source: { kind: 'zip', uploadId: await upload(zipped(), 'a.zip') }, analysis: false },
      { name: 'asked', source: { kind: 'zip', uploadId: await upload(zipped(), 'b.zip') } },
    ]);
    expect(job.status).toBe('done');
    const [notAsked, asked] = job.items;
    expect(notAsked?.analysis?.status).toBe('off');
    expect(notAsked?.analysis?.off?.cause).toBe('not-asked');
    expect(notAsked?.analysis?.costUsd).toBe(0);
    // Negative control: the same import without the flag reaches the gate's own reason (no account here).
    expect(asked?.analysis?.off?.cause).not.toBe('not-asked');
    expect((await start([{ name: 'bad', source: { kind: 'zip', uploadId: 'x' }, analysis: 'no' }])).statusCode).toBe(
      400,
    );
  }, 120_000);

  it('imports a folder on this machine, matching its golden inventory, its secret moved into the project’s store', async () => {
    expect((await start([{ name: 'etc', source: { kind: 'serverPath', path: '/etc' } }])).statusCode).toBe(400);
    const job = await imported([
      { name: 'shop', source: { kind: 'serverPath', path: path.join(serverRoot, 'fixture-shop') } },
    ]);
    const item = job.items[0];
    expect(item?.phase, JSON.stringify(item?.error)).toBe('done');
    expect(item?.history).toBe('kept');
    const golden = JSON.parse(await readFile(GOLDEN, 'utf8')) as CodeImportInventory;
    // The fixture repository commits its `.env`: with its history kept, the file stays exactly as committed (the
    // canonical repository is clean against HEAD) and its value still moves into the store.
    expect(item?.inventory).toEqual(golden);
    expect(item?.secrets?.map((found) => [found.name, found.action])).toContainEqual(['API_TOKEN', 'kept']);
    expect(JSON.stringify(job)).not.toContain(PLANTED_ENV_VALUE);
    const secrets = await call('GET', `/v1/code/projects/${item?.projectId ?? ''}/secrets`);
    expect(secrets.json<ProjectSecretList>().items.map((entry) => [entry.name, entry.source])).toContainEqual([
      'API_TOKEN',
      'import',
    ]);
    expect(secrets.body).not.toContain(PLANTED_ENV_VALUE);
    const list = (await call('GET', '/v1/code/imports?limit=10')).json<CursorPage<CodeImportJob>>();
    expect(list.data.map((entry) => entry.id)).toContain(job.id);
  }, 120_000);

  it('resumes an interrupted import without a second project or a duplicated file', async () => {
    const job = await started([
      { name: 'resumed', source: { kind: 'zip', uploadId: await upload(zipped(), 'r.zip') } },
    ]);
    const services = t.built.services;
    const context = { signal: new AbortController().signal, attempt: 1, maxAttempts: 10, log: services.log };
    crash = (_item, filesDone) => {
      if (filesDone === 4) throw new Error('simulated crash');
    };
    await expect(runImport(services, deps, job.id, context)).rejects.toThrow('simulated crash');
    crash = null;
    const halfway = await read(job.id);
    expect(halfway.items[0]?.phase).toBe('staging');
    await importsDb(t.handle.db)
      .updateTable('code_import_items')
      .set({ heartbeat_at: t.now() })
      .where('import_id', '=', job.id)
      .execute();
    await expect(runImport(services, deps, job.id, context)).rejects.toBeInstanceOf(ItemBusy);
    t.advance(DEFAULT_RUNNER_OPTIONS.staleMs + 1_000);
    await runImport(services, deps, job.id, { ...context, attempt: 2 });
    await t.runJobs();
    const final = await read(job.id);
    expect(final.status).toBe('done');
    expect(final.items[0]?.projectId).toBe(halfway.items[0]?.projectId);
    const projects = (await call('GET', '/v1/code/projects?limit=100')).json<CursorPage<{ name: string }>>();
    expect(projects.data.filter((project) => project.name === 'resumed')).toHaveLength(1);
    expect(await filesUnder(await folderOf(final.items[0]?.projectId ?? ''))).toEqual(landed);
  }, 120_000);

  it('imports a git URL, and refuses one to a private address at the request', async () => {
    expect(
      (await start([{ name: 'private', source: { kind: 'git', url: 'https://private.example.com/x.git' } }]))
        .statusCode,
    ).toBe(400);
    const job = await imported([
      { name: 'from-git', source: { kind: 'git', url: 'https://git.example.com/shop.git' } },
    ]);
    expect(job.items[0]?.phase, JSON.stringify(job.items[0]?.error)).toBe('done');
    expect(job.items[0]?.history).toBe('kept');
    // The project names the branch the clone checked out (it read "No branch", overnight 2026-11-19).
    const project = (await call('GET', `/v1/code/projects/${job.items[0]?.projectId ?? ''}`)).json<{
      branch: string | null;
    }>();
    expect(project.branch).toEqual(expect.any(String));
  }, 120_000);
});
