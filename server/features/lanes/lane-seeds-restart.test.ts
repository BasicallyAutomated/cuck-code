/** After an engine restart (the in-memory record is gone) a lane's note still says what was lent to it. */
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { forgetLentFiles, lentFilesNote } from './seed-files.ts';
import { laneWorkspacesOf } from './workspace.ts';

let t: TestServer;
let project: CodeProject;

beforeAll(async () => {
  t = await testServer({ PROJECT_FOLDER: FIXTURE_FOLDER });
  const created = await t.request('POST', '/v1/code/projects', { body: { name: 'Seeds', source: { kind: 'sample' } } });
  expect(created.statusCode).toBe(200);
  project = created.json<CodeProject>();
});

afterAll(async () => {
  await t.close();
});

describe('what was lent to a lane, after a restart', () => {
  it('is still in the lane’s note when the in-memory record is gone', async () => {
    const services = t.built.services;
    const dir = (await folderOfProject(services, project.id)) ?? '';
    await writeFile(path.join(dir, '.gitignore'), '.env*\n');
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'add', '.gitignore'], { cwd: dir });
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'ignore'], {
      cwd: dir,
    });
    await writeFile(path.join(dir, '.env.kept'), 'K=1\n');
    const { lanes } = await laneWorkspacesOf(services).lanes({
      id: project.id,
      name: project.name,
      place: { id: project.id, scope: 'personal', orgId: null, ownerId: LOCAL_USER_ID },
      settings: { ...project.settings, laneSeedFiles: ['.env*'] },
      dir,
    });
    const { lane } = await lanes.open({
      projectId: project.id,
      title: 'restart',
      branch: 'lane/restart',
      claims: [],
      mode: 'acceptEdits',
      workers: [],
      openedBy: null,
    });
    expect(lentFilesNote(lane.id, lane.tree.path)).toContain('.env.kept');
    forgetLentFiles(lane.id);
    expect(lentFilesNote(lane.id, lane.tree.path)).toContain('.env.kept');
  });
});
