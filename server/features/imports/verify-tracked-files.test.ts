/**
 * An imported repository keeps every file git tracks, even one an ignore list names (found importing real projects
 * on apphost: Robot Game's committed `tools/__pycache__/*.pyc` landed as deleted files in the canonical working tree,
 * and AutoHUB tracks 23 source files under folders named `build/` and `coverage/`). Ignore rules never apply to a file
 * git tracks; dropping one leaves a tree whose first `commit -a` deletes it. Through the real import route:
 *
 *  - the CLI's folder zip WITH the git bundle: every tracked file is there (a default-ignored folder, a file the repo's
 *    own .gitignore names but tracks), the working tree is clean against HEAD;
 *  - a plain folder (no git): the default ignore list still applies (`dist/` stays out).
 *
 * Negative control: before the fix the first fails (the unzip and the walk dropped tracked files).
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeImportJob } from '../../../src/api/contract/index.ts';
import { zipFolder } from '../../../packages/cli/src/transfer/project.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { folderOfProject } from '../project-folders/folder.ts';

const TOKEN = 'local-tracked-files-token-0123456789abcdef';
const CHUNK = 1024 * 1024;

const gitIn = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], {
    cwd,
    stdio: 'pipe',
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' },
  }).toString();

describe('an imported repository keeps every file git tracks', () => {
  let base = '';
  let source = '';
  let t: TestServer;
  let withHistory = '';
  let plainFolder = '';

  const request = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await request(method, url, body);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }
  async function upload(bytes: Uint8Array, name: string): Promise<string> {
    const { uploadId } = await call<{ uploadId: string }>('POST', '/v1/uploads', {
      name,
      mimeType: 'application/zip',
      sizeBytes: bytes.length,
    });
    for (let index = 0, offset = 0; offset < bytes.length; index += 1, offset += CHUNK) {
      const chunk = await t.request('PUT', `/v1/uploads/${uploadId}/chunks/${String(index)}`, {
        token: TOKEN,
        body: bytes.subarray(offset, offset + CHUNK),
      });
      expect(chunk.statusCode, chunk.body).toBe(204);
    }
    expect((await request('POST', `/v1/uploads/${uploadId}/complete`)).statusCode).toBe(200);
    return uploadId;
  }
  async function importZip(zip: Buffer, name: string): Promise<string> {
    const job = await call<CodeImportJob>('POST', '/v1/code/imports', {
      projects: [{ name, source: { kind: 'zip', uploadId: await upload(zip, `${name}.zip`) }, analysis: false }],
    });
    await t.runJobs();
    const done = await call<CodeImportJob>('GET', `/v1/code/imports/${job.id}`);
    expect(done.status, JSON.stringify(done.items)).toBe('done');
    const dir = await folderOfProject(t.built.services, done.items[0]?.projectId ?? '');
    if (dir === null) throw new Error('no project folder');
    return dir;
  }

  const TRACKED = [
    '.gitignore',
    'README.md',
    'tools/__pycache__/palettes.cpython-312.pyc',
    'scripts/build/run.ts',
    'coverage/report.md',
    'notes/keep.log',
  ];

  beforeAll(async () => {
    base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-tracked-')));
    source = path.join(base, 'source');
    for (const name of TRACKED.filter((n) => n !== '.gitignore')) {
      await mkdir(path.dirname(path.join(source, name)), { recursive: true });
      await writeFile(path.join(source, name), `${name}\n`);
    }
    await writeFile(path.join(source, '.gitignore'), '*.log\n');
    gitIn(source, 'init', '-q', '-b', 'main');
    gitIn(source, 'add', '-A');
    gitIn(
      source,
      'add',
      '-f',
      'notes/keep.log',
      'tools/__pycache__/palettes.cpython-312.pyc',
      'scripts/build/run.ts',
      'coverage/report.md',
    );
    gitIn(source, 'commit', '-q', '-m', 'first');
    const bundleFile = path.join(base, 'repo.bundle');
    gitIn(source, 'bundle', 'create', '-q', bundleFile, '--all');
    const bundle = await readFile(bundleFile);
    // A plain folder: no git, a build output folder the defaults keep out.
    plainFolder = path.join(base, 'plain');
    await mkdir(path.join(plainFolder, 'dist'), { recursive: true });
    await writeFile(path.join(plainFolder, 'index.ts'), 'x\n');
    await writeFile(path.join(plainFolder, 'dist', 'out.js'), 'y\n');

    t = await testServer(
      {
        LOCAL_TOKEN: TOKEN,
        PROJECTS_ROOT: path.join(base, 'projects-root'),
        UPLOAD_CHUNK_BYTES: String(CHUNK),
        UPLOAD_MAX_BYTES: String(64 * 1024 * 1024),
      },
      LOCAL_MODULES,
    );
    withHistory = await importZip((await zipFolder(source, bundle)).zip, 'With history');
    plainFolder = await importZip((await zipFolder(plainFolder, null)).zip, 'Plain');
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(base, { recursive: true, force: true });
  });

  it('with the bundle: every tracked file landed, the working tree is clean against HEAD', () => {
    expect(gitIn(withHistory, 'ls-files').trim().split('\n').sort()).toEqual([...TRACKED].sort());
    for (const name of TRACKED) expect(existsSync(path.join(withHistory, ...name.split('/'))), name).toBe(true);
    expect(gitIn(withHistory, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
  });

  it('a plain folder (no git): the default ignore list still keeps build output out', () => {
    expect(existsSync(path.join(plainFolder, 'index.ts'))).toBe(true);
    expect(existsSync(path.join(plainFolder, 'dist'))).toBe(false);
  });
});
