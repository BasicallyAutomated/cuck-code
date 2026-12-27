/**
 * An imported repository whose history came with it is left exactly as committed (found importing AutoHUB and Cuck
 * Code into apphost with `--keep-history`: the secret step rewrote 6 and 3 committed test fixtures to their
 * `[secret:NAME]` markers, so the canonical working tree was dirty against HEAD, its first `commit -a` would have
 * committed the markers, and a script whose key check reads the fixture broke). A value a commit already holds is one
 * `git show` away: rewriting the working copy protects nothing and changes the project. Through the real import route:
 *
 *  - the CLI's folder zip WITH the git bundle: a committed file holding a token and a committed `.env` stay as they are
 *    (the tree is clean against HEAD); each value still reaches the project's secret store, reported as `kept`;
 *  - a zip whose files are newer than the bundle's HEAD: the changed file is NOT history, so its value is redacted;
 *  - a plain folder (no git): redacted and removed as before (the "Imported" commit must never hold a value).
 *
 * Negative control: before the fix the first fails (the committed files were rewritten and the `.env` removed).
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeImportItem, CodeImportJob, ProjectSecretList } from '../../../src/api/contract/index.ts';
import { zipFolder } from '../../../packages/cli/src/transfer/project.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { folderOfProject } from '../project-folders/folder.ts';

const TOKEN = 'local-committed-secrets-token-0123456789ab';
const CHUNK = 1024 * 1024;
// Built at run time so this file holds no secret shape of its own.
const COMMITTED_TOKEN = ['gh', 'p_', 'Cm1', 'k'.repeat(30), 'T7q2'].join('');
const CHANGED_TOKEN = ['gh', 'p_', 'Ch9', 'w'.repeat(30), 'Z4n8'].join('');
const ENV_VALUE = ['committed', 'env', 'value', '7c2e'].join('-');
const CONFIG = `export const releaseToken = '${COMMITTED_TOKEN}';\n`;
const ENV = `STRIPE_KEY=${ENV_VALUE}\n`;

const gitIn = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], {
    cwd,
    stdio: 'pipe',
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' },
  }).toString();

interface Imported {
  readonly dir: string;
  readonly item: CodeImportItem;
}

describe('an imported repository with its history is left as committed', () => {
  let base = '';
  let t: TestServer;
  let withHistory: Imported;
  let changedAfterCommit: Imported;
  let plain: Imported;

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
  async function importZip(zip: Buffer, name: string): Promise<Imported> {
    const job = await call<CodeImportJob>('POST', '/v1/code/imports', {
      projects: [{ name, source: { kind: 'zip', uploadId: await upload(zip, `${name}.zip`) }, analysis: false }],
    });
    await t.runJobs();
    const done = await call<CodeImportJob>('GET', `/v1/code/imports/${job.id}`);
    expect(done.status, JSON.stringify(done.items)).toBe('done');
    const item = done.items[0];
    if (item === undefined) throw new Error('no import item');
    const dir = await folderOfProject(t.built.services, item.projectId ?? '');
    if (dir === null) throw new Error('no project folder');
    return { dir, item };
  }
  const actions = (item: CodeImportItem) =>
    (item.secrets ?? []).map((found) => [found.foundAt.split(':')[0], found.action, found.status]).sort();

  beforeAll(async () => {
    base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-committed-secrets-')));
    const source = path.join(base, 'source');
    await mkdir(path.join(source, 'src'), { recursive: true });
    await mkdir(path.join(source, 'config'), { recursive: true });
    await writeFile(path.join(source, 'README.md'), '# Fixture\n');
    await writeFile(path.join(source, 'src', 'config.ts'), CONFIG);
    await writeFile(path.join(source, 'src', 'extra.ts'), 'export const extra = 1;\n');
    await writeFile(path.join(source, 'config', '.env'), ENV);
    gitIn(source, 'init', '-q', '-b', 'main');
    gitIn(source, 'add', '-A');
    gitIn(source, 'commit', '-q', '-m', 'first');
    const bundleFile = path.join(base, 'repo.bundle');
    gitIn(source, 'bundle', 'create', '-q', bundleFile, '--all');
    const bundle = await readFile(bundleFile);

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
    // A file changed after the commit the bundle holds (the zip carries the newer files): its value is not history.
    await writeFile(path.join(source, 'src', 'extra.ts'), `export const extra = '${CHANGED_TOKEN}';\n`);
    gitIn(source, 'commit', '-q', '-am', 'second, not in the bundle');
    changedAfterCommit = await importZip((await zipFolder(source, bundle)).zip, 'Changed after commit');
    await writeFile(path.join(source, 'src', 'extra.ts'), 'export const extra = 1;\n');
    await rm(path.join(source, '.git'), { recursive: true, force: true });
    plain = await importZip((await zipFolder(source, null)).zip, 'Plain');
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(base, { recursive: true, force: true });
  });

  it('with the bundle: committed files stay as committed and the working tree is clean against HEAD', async () => {
    expect(withHistory.item.history).toBe('kept');
    expect(gitIn(withHistory.dir, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
    expect(await readFile(path.join(withHistory.dir, 'src', 'config.ts'), 'utf8')).toBe(CONFIG);
    expect(await readFile(path.join(withHistory.dir, 'config', '.env'), 'utf8')).toBe(ENV);
  });

  it('with the bundle: each committed value still reaches the store, reported as kept, never as a value', async () => {
    expect(actions(withHistory.item)).toEqual([
      ['config/.env', 'kept', 'stored'],
      ['src/config.ts', 'kept', 'stored'],
    ]);
    const secrets = await call<ProjectSecretList>(
      'GET',
      `/v1/code/projects/${withHistory.item.projectId ?? ''}/secrets`,
    );
    expect(secrets.items.map((entry) => entry.name).sort()).toEqual(
      (withHistory.item.secrets ?? []).map((found) => found.name).sort(),
    );
    expect(JSON.stringify(withHistory.item)).not.toContain(COMMITTED_TOKEN);
    expect(JSON.stringify(withHistory.item)).not.toContain(ENV_VALUE);
  });

  it('a file changed after the last commit is not history: its value is redacted, the committed ones kept', async () => {
    const extra = await readFile(path.join(changedAfterCommit.dir, 'src', 'extra.ts'), 'utf8');
    expect(extra).not.toContain(CHANGED_TOKEN);
    expect(extra).toContain('[secret:');
    expect(await readFile(path.join(changedAfterCommit.dir, 'src', 'config.ts'), 'utf8')).toBe(CONFIG);
    expect(actions(changedAfterCommit.item)).toEqual([
      ['config/.env', 'kept', 'stored'],
      ['src/config.ts', 'kept', 'stored'],
      ['src/extra.ts', 'redacted', 'stored'],
    ]);
  });

  it('a plain folder (no git): values are redacted and the .env removed before the "Imported" commit', async () => {
    expect(plain.item.history).toBe('imported');
    const config = await readFile(path.join(plain.dir, 'src', 'config.ts'), 'utf8');
    expect(config).not.toContain(COMMITTED_TOKEN);
    expect(config).toContain('[secret:');
    expect(existsSync(path.join(plain.dir, 'config', '.env'))).toBe(false);
    expect(gitIn(plain.dir, 'log', '-p', '--all')).not.toContain(COMMITTED_TOKEN);
    expect(actions(plain.item)).toEqual([
      ['config/.env', 'removed', 'stored'],
      ['src/config.ts', 'redacted', 'stored'],
    ]);
  });
});
