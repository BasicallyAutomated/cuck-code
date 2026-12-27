/**
 * A project made from the app's own source: it has the published files and history, is connected to the published
 * repository, and a version published later merges into the person's own. The bundle and the repository are a tiny
 * stand-in made here; the merge itself over HTTP is ../online-repos/online-repos.test.ts.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { brand } from '../../../brand/brand.config.ts';
import type { CodeProject, OnlineReposData } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { setAppSource, SOURCE_REPO } from './app-source.ts';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await run('git', ['-c', 'user.name=M', '-c', 'user.email=m@example.com', ...args], { cwd })).stdout.trim();

describe('a project from the app’s own source', () => {
  let t: TestServer;
  let root: string;
  let bundle: string;
  const create = () =>
    t.request('POST', '/v1/code/projects', { body: { name: 'My version', source: { kind: 'appSource' } } });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'app-source-'));
    const source = path.join(root, 'published');
    await git(root, 'init', '-q', '-b', 'main', source);
    for (const version of ['0.1.0', '0.2.0']) {
      await writeFile(path.join(source, 'version.txt'), `${version}\n`);
      await git(source, 'add', '-A');
      await git(source, 'commit', '-qm', version);
      await git(source, 'tag', `v${version}`);
    }
    bundle = path.join(root, 'source.bundle');
    await git(source, 'bundle', 'create', '-q', bundle, 'main', '--tags');
    t = await testServer();
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('has the files, the history and the way to later versions', async () => {
    setAppSource(t.built.services, { bundle, repo: SOURCE_REPO });
    const made = await create();
    expect(made.statusCode, made.body).toBe(200);
    const project = made.json<CodeProject>();
    expect(project.branch).toBe('main');
    const dir = (await folderOfProject(t.built.services, project.id)) ?? '';
    expect(await readFile(path.join(dir, 'version.txt'), 'utf8')).toBe('0.2.0\n');
    expect((await git(dir, 'log', '--format=%s')).split('\n')).toEqual(['0.2.0', '0.1.0']);
    expect(await git(dir, 'status', '--porcelain')).toBe('');
    expect(await git(dir, 'remote')).toBe('');
    const online = await t.request('GET', `/v1/code/projects/${project.id}/online-repos`);
    expect(online.json<OnlineReposData>().repos).toMatchObject([
      { name: brand.app.name, url: SOURCE_REPO, branch: 'main', credentialSecret: null, checkedAt: null },
    ]);
  });

  it('says so, and leaves no project behind, when the source can be had from neither place', async () => {
    const nowhere = path.join(root, 'nowhere');
    setAppSource(t.built.services, { bundle: nowhere, repo: nowhere });
    const before = (await t.request('GET', '/v1/code/projects?limit=50')).json<{ data: unknown[] }>().data.length;
    const refused = await create();
    expect(refused.statusCode).toBe(503);
    expect(refused.body).toContain('could not be fetched');
    const after = (await t.request('GET', '/v1/code/projects?limit=50')).json<{ data: unknown[] }>().data.length;
    expect(after).toBe(before);
  });
});
