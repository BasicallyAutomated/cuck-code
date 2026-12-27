/**
 * The lanes view and blame over HTTP (A2.21, A2.30), in local mode (git on this machine, SQLite): a lane opened on
 * the sample project shows its commits ahead of and behind `main` through `GET …/lanes`, and `GET …/blame` on a line
 * the lane's agent committed answers the session that wrote it (the commit's `Cuck-Session` trailer).
 */
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeBlame, CodeProject, LaneList } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { laneWorkspacesOf } from './workspace.ts';

let t: TestServer;
let project: CodeProject;

beforeAll(async () => {
  t = await testServer({ PROJECT_FOLDER: FIXTURE_FOLDER });
  const created = await t.request('POST', '/v1/code/projects', { body: { name: 'Lanes', source: { kind: 'sample' } } });
  expect(created.statusCode).toBe(200);
  project = created.json<CodeProject>();
});

afterAll(async () => {
  await t.close();
});

describe('the lanes module', () => {
  it('lists a lane with its ahead/behind, and blames a line back to its session', async () => {
    const empty = await t.request('GET', `/v1/code/projects/${project.id}/lanes?limit=20`);
    expect(empty.statusCode).toBe(200);
    expect(empty.json<LaneList>().data).toEqual([]);

    const services = t.built.services;
    const dir = (await folderOfProject(services, project.id)) ?? '';
    const { lanes, git } = await laneWorkspacesOf(services).lanes({
      id: project.id,
      name: project.name,
      place: { id: project.id, scope: 'personal', orgId: null, ownerId: LOCAL_USER_ID },
      settings: project.settings,
      dir,
    });
    const { lane } = await lanes.open({
      projectId: project.id,
      title: 'Docs',
      branch: 'lane/docs',
      claims: ['README.md'],
      mode: 'acceptEdits',
      workers: [{ kind: 'session', id: 'session-docs', name: 'docs-agent' }],
      openedBy: 'session-docs',
    });
    // The first GET opened the project's lanes over its real folder; the lane's tree is under WORKTREES_ROOT, off the
    // project's folder (devices D2), and its record is in the table.
    expect(lane.tree.path.startsWith(path.join(path.resolve(t.config.WORKTREES_ROOT), project.id))).toBe(true);
    expect(path.relative(git.repoRoot, lane.tree.path).startsWith('..')).toBe(true);
    await laneWorkspacesOf(services).store.flush();
    const stored = await sql<{ id: string }>`select id from cuck_lanes where id = ${lane.id}`.execute(services.db);
    expect(stored.rows).toEqual([{ id: lane.id }]);
    await writeFile(path.join(lane.tree.path, 'README.md'), '# tiny-math\n\nA line the agent wrote.\n');
    await git.commit({
      worktree: lane.tree.path,
      message: 'docs: a line',
      paths: null,
      trailers: { 'Cuck-Session': 'session-docs', 'Cuck-Lane': lane.id },
    });

    const listed = await t.request('GET', `/v1/code/projects/${project.id}/lanes?limit=20`);
    expect(listed.statusCode).toBe(200);
    expect(listed.json<LaneList>().data).toMatchObject([
      { id: lane.id, branch: 'lane/docs', base: 'main', ahead: 1, behind: 0, status: 'active', claims: ['README.md'] },
    ]);

    const blamed = await t.request(
      'GET',
      `/v1/code/projects/${project.id}/blame?path=README.md&line=3&laneId=${lane.id}`,
    );
    expect(blamed.statusCode).toBe(200);
    expect(blamed.json<CodeBlame>()).toMatchObject({ line: 3, sessionId: 'session-docs', laneId: lane.id });
    // The project's own tree (main) does not have the line: its first line is the sample's own commit.
    const own = await t.request('GET', `/v1/code/projects/${project.id}/blame?path=README.md&line=1`);
    expect(own.json<CodeBlame>()).toMatchObject({ sessionId: null });
    // The lane trees stay out of the project's git status.
    const status = await t.request('GET', `/v1/code/projects/${project.id}/git/status`);
    expect(JSON.stringify(status.json())).not.toContain(FIXTURE_FOLDER);
    const missing = await t.request('GET', `/v1/code/projects/${project.id}/blame?path=README.md&line=1&laneId=nope`);
    expect(missing.statusCode).toBe(404);
  });
});
