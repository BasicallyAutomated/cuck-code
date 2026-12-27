/** A lane opened on a project gets the project's installed dependencies lent to its tree (backlog E1-lanes-git-02). */
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { lstat, mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { laneWorkspacesOf } from './workspace.ts';

let t: TestServer;
let project: CodeProject;

beforeAll(async () => {
  t = await testServer({ PROJECT_FOLDER: FIXTURE_FOLDER });
  const created = await t.request('POST', '/v1/code/projects', { body: { name: 'Lent', source: { kind: 'sample' } } });
  expect(created.statusCode).toBe(200);
  project = created.json<CodeProject>();
});

afterAll(async () => {
  await t.close();
});

describe('a lane tree', () => {
  it('is lent the project node_modules, and its workspace packages resolve inside the lane', async () => {
    const services = t.built.services;
    const dir = (await folderOfProject(services, project.id)) ?? '';
    // An installed dependency, and a workspace package linked into node_modules (as pnpm does).
    await mkdir(path.join(dir, 'node_modules', 'dep'), { recursive: true });
    await writeFile(path.join(dir, 'node_modules', 'dep', 'index.js'), 'module.exports = 1;\n');
    await mkdir(path.join(dir, 'node_modules', '@ws'), { recursive: true });
    await symlink(path.join('..', '..', 'src'), path.join(dir, 'node_modules', '@ws', 'src'), 'dir');
    const { lanes } = await laneWorkspacesOf(services).lanes({
      id: project.id,
      name: project.name,
      place: { id: project.id, scope: 'personal', orgId: null, ownerId: LOCAL_USER_ID },
      settings: project.settings,
      dir,
    });
    const { lane } = await lanes.open({
      projectId: project.id,
      title: 'Lent',
      branch: 'lane/lent',
      claims: [],
      mode: 'acceptEdits',
      workers: [],
      openedBy: null,
    });
    const nm = path.join(lane.tree.path, 'node_modules');
    expect(await readFile(path.join(nm, 'dep', 'index.js'), 'utf8')).toContain('module.exports');
    // The workspace link points at the lane's own package folder, not the main checkout's.
    const resolved = await realpath(path.join(nm, '@ws', 'src'));
    expect(resolved).toBe(await realpath(path.join(lane.tree.path, 'src')));
    expect((await lstat(path.join(nm, 'dep'))).isSymbolicLink()).toBe(true);
  });
});
