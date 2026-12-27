/**
 * A project's local inputs on the engine (devices D7): GET/PATCH …/worktree-inputs keep the declared list (cleaned,
 * a path out of the repository refused), and a tree made on the HUB gets them from the hub's own source through
 * `linkInputsIntoHubTree`, with what the source lacks reported missing and nothing thrown.
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, WorktreeInputs } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { linkInputsIntoHubTree } from './worktree-inputs.ts';

describe('local inputs of a project (D7)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'worktree-inputs-'));
    t = await testServer({ PROJECTS_ROOT: join(root, 'projects') });
    const response = await t.request('POST', '/v1/code/projects', {
      token: t.local.accessToken,
      body: { name: 'Nested Game', source: { kind: 'empty' } },
    });
    projectId = response.json<CodeProject>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('starts empty, saves a cleaned list, and refuses a path out of the repository', async () => {
    const url = `/v1/code/projects/${projectId}/worktree-inputs`;
    const first = await t.request('GET', url, { token: t.local.accessToken });
    expect(first.json<WorktreeInputs>()).toEqual({ projectId, paths: [], canChange: true });

    const saved = await t.request('PATCH', url, {
      token: t.local.accessToken,
      body: { paths: [' RawAssets', 'games/**/disc', 'RawAssets'] },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json<WorktreeInputs>().paths).toEqual(['RawAssets', 'games/**/disc']);
    expect((await t.request('GET', url, { token: t.local.accessToken })).json<WorktreeInputs>().paths).toEqual([
      'RawAssets',
      'games/**/disc',
    ]);

    const refused = await t.request('PATCH', url, { token: t.local.accessToken, body: { paths: ['../outside'] } });
    expect(refused.statusCode).toBe(400);
  });

  it('a new hub tree gets the declared inputs from the hub’s own source; a missing one is reported', async () => {
    const workerDir = join(root, 'hub-config', 'worker');
    const source = join(root, 'original checkout');
    mkdirSync(join(source, 'RawAssets'), { recursive: true });
    writeFileSync(join(source, 'RawAssets', 'part1.bin'), 'disc');
    mkdirSync(workerDir, { recursive: true });
    writeFileSync(
      join(workerDir, 'tree-inputs.json'),
      JSON.stringify({ version: 1, projects: { [projectId]: { root: source, paths: {} } } }),
    );
    const tree = join(root, 'worktrees', projectId, 'feat_x');
    mkdirSync(tree, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: tree });

    const state = await linkInputsIntoHubTree({ db: t.handle.db, projectId, treeDir: tree, mode: 'link', workerDir });
    expect(state).toEqual({ linked: ['RawAssets'], missing: ['games/**/disc'] });
    expect(lstatSync(join(tree, 'RawAssets')).isSymbolicLink()).toBe(true);

    const none = await linkInputsIntoHubTree({ db: t.handle.db, projectId, treeDir: tree, mode: 'none', workerDir });
    expect(none).toEqual({ linked: [], missing: ['RawAssets', 'games/**/disc'] });
  });
});
