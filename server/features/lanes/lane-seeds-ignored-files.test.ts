/** A lane gets the project's listed gitignored files, which never enter its diff (backlog branch-sync-gaps, lane-missing-generated-artifacts, ignored-files-not-synced). */
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { lentFilesOf } from './seed-files.ts';
import { laneWorkspacesOf } from './workspace.ts';

let t: TestServer;
let project: CodeProject;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });

beforeAll(async () => {
  t = await testServer({ PROJECT_FOLDER: FIXTURE_FOLDER });
  const created = await t.request('POST', '/v1/code/projects', { body: { name: 'Seeds', source: { kind: 'sample' } } });
  expect(created.statusCode).toBe(200);
  project = created.json<CodeProject>();
});

afterAll(async () => {
  await t.close();
});

async function openLane(settings: Partial<CodeProject['settings']>, branch: string) {
  const services = t.built.services;
  const dir = (await folderOfProject(services, project.id)) ?? '';
  const { lanes } = await laneWorkspacesOf(services).lanes({
    id: project.id,
    name: project.name,
    place: { id: project.id, scope: 'personal', orgId: null, ownerId: LOCAL_USER_ID },
    settings: { ...project.settings, ...settings },
    dir,
  });
  const { lane } = await lanes.open({
    projectId: project.id,
    title: branch,
    branch,
    claims: [],
    mode: 'acceptEdits',
    workers: [],
    openedBy: null,
  });
  return { dir, lane, lanes };
}

describe('a lane seeded with ignored files', () => {
  it('gets the listed ignored files and folders, and none of them shows in its diff', async () => {
    const services = t.built.services;
    const dir = (await folderOfProject(services, project.id)) ?? '';
    await writeFile(path.join(dir, '.gitignore'), '.env*\ngen/\nscratch.txt\n');
    git(dir, 'add', '.gitignore');
    git(dir, 'commit', '-m', 'ignore secrets');
    await writeFile(path.join(dir, '.env.local'), 'KEY=1\n');
    await mkdir(path.join(dir, 'gen'), { recursive: true });
    await writeFile(path.join(dir, 'gen', 'client.ts'), 'export const client = 1;\n');
    await writeFile(path.join(dir, 'scratch.txt'), 'not listed\n');
    await writeFile(path.join(dir, 'tracked-note.txt'), 'untracked, not ignored\n');
    const { lane } = await openLane({ laneSeedFiles: ['.env*', 'gen', 'tracked-note.txt'] }, 'lane/seeds');
    const tree = lane.tree.path;
    expect(await readFile(path.join(tree, '.env.local'), 'utf8')).toBe('KEY=1\n');
    expect(await readFile(path.join(tree, 'gen', 'client.ts'), 'utf8')).toContain('client');
    expect((await lstat(path.join(tree, 'gen'))).isSymbolicLink()).toBe(true);
    // Only what git ignores is lent: not an unlisted ignored file, nor a listed file that is not ignored.
    await expect(lstat(path.join(tree, 'scratch.txt'))).rejects.toThrow();
    await expect(lstat(path.join(tree, 'tracked-note.txt'))).rejects.toThrow();
    // Nothing lent shows in the lane's status, and `git add -A` stages none of it.
    expect(git(tree, 'status', '--porcelain')).toBe('');
    git(tree, 'add', '-A');
    expect(git(tree, 'diff', '--cached', '--name-only')).toBe('');
    // The lane's note tells what was lent.
    expect([...lentFilesOf(lane.id)].sort()).toEqual(['.env.local', 'gen']);
  });

  it('lends nothing when the list is empty', async () => {
    const { lane } = await openLane({ laneSeedFiles: [] }, 'lane/no-seeds');
    await expect(lstat(path.join(lane.tree.path, '.env.local'))).rejects.toThrow();
    expect(lentFilesOf(lane.id)).toEqual([]);
  });

  it('lends a file made after the lane opened when the lane is synced', async () => {
    const { dir, lane, lanes } = await openLane({ laneSeedFiles: ['.env*'] }, 'lane/late');
    await writeFile(path.join(dir, '.env.late'), 'LATE=1\n');
    await lanes.seedFiles(lane);
    expect(await readFile(path.join(lane.tree.path, '.env.late'), 'utf8')).toBe('LATE=1\n');
  });
});
