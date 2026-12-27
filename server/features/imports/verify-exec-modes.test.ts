/**
 * An imported project keeps its executable files executable (found importing a real project on apphost: the
 * canonical repository showed `mode change 100755 => 100644` on every script, and a HEAD-only import committed them
 * as plain files). Through the real import route, in local mode:
 *
 *  - the CLI's folder zip WITH the git bundle: the working tree is clean against HEAD and the script is executable;
 *  - the same zip WITHOUT a bundle (HEAD-only, the engine makes the commit): the commit's tree is the source's tree,
 *    script mode included;
 *  - a zip that records no modes at all (an older CLI) with the bundle: the bundle's HEAD decides, still clean.
 *
 * Negative control: before the fix all three fail (the extractor and the staging copy wrote every file 0600, and the
 * CLI's zip said 0644 for every entry).
 */
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeImportJob } from '../../../src/api/contract/index.ts';
import { zipFolder } from '../../../packages/cli/src/transfer/project.ts';
import { writeZip } from '../../core/storage/zip-write.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { IMPORT_GIT_BUNDLE } from './git-bundle.ts';

const TOKEN = 'local-exec-modes-token-0123456789abcdef';
const CHUNK = 1024 * 1024;

const gitIn = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], {
    cwd,
    stdio: 'pipe',
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' },
  }).toString();

describe('an imported project keeps its executable files executable', () => {
  let base = '';
  let source = '';
  let t: TestServer;
  let withHistory = '';
  let headOnly = '';
  let noModes = '';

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
  const executable = async (file: string): Promise<boolean> => ((await stat(file)).mode & 0o100) !== 0;

  beforeAll(async () => {
    base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-exec-modes-')));
    source = path.join(base, 'source');
    await mkdir(path.join(source, 'scripts'), { recursive: true });
    await writeFile(path.join(source, 'scripts', 'build.sh'), '#!/bin/sh\necho build\n');
    await chmod(path.join(source, 'scripts', 'build.sh'), 0o755);
    await writeFile(path.join(source, 'README.md'), '# Modes\n');
    gitIn(source, 'init', '-q', '-b', 'main');
    gitIn(source, 'add', '-A');
    gitIn(source, 'commit', '-q', '-m', 'first');
    await writeFile(path.join(source, 'README.md'), '# Modes\n\nTwo.\n');
    gitIn(source, 'commit', '-q', '-am', 'second');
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
    headOnly = await importZip((await zipFolder(source, null)).zip, 'Head only');
    // An older CLI's zip: every entry a plain 0644 file, the bundle beside them.
    noModes = await importZip(
      writeZip([
        { name: 'README.md', data: await readFile(path.join(source, 'README.md')) },
        { name: 'scripts/build.sh', data: await readFile(path.join(source, 'scripts', 'build.sh')) },
        { name: IMPORT_GIT_BUNDLE, data: bundle, method: 0 },
      ]),
      'No modes',
    );
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(base, { recursive: true, force: true });
  });

  it('with the bundle: the working tree is clean against HEAD and the script is executable', async () => {
    expect(gitIn(withHistory, 'rev-parse', 'main').trim()).toBe(gitIn(source, 'rev-parse', 'HEAD').trim());
    expect(gitIn(withHistory, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
    expect(await executable(path.join(withHistory, 'scripts', 'build.sh'))).toBe(true);
    expect(await executable(path.join(withHistory, 'README.md'))).toBe(false);
  });

  it('HEAD-only: the engine’s commit has the source’s tree, the script’s mode included', () => {
    expect(gitIn(headOnly, 'ls-files', '-s', 'scripts/build.sh').startsWith('100755 ')).toBe(true);
    expect(gitIn(headOnly, 'rev-parse', 'main^{tree}').trim()).toBe(gitIn(source, 'rev-parse', 'HEAD^{tree}').trim());
    expect(gitIn(headOnly, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
  });

  it('a zip that records no modes, with the bundle: HEAD decides, the tree is still clean', async () => {
    expect(gitIn(noModes, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
    expect(await executable(path.join(noModes, 'scripts', 'build.sh'))).toBe(true);
  });
});
