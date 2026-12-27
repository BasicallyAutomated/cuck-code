/**
 * L.14's proof: readable project folders and the one-time move, on the real app (every local module, SQLite).
 *
 *  1. A new project lives at `<root>/<its readable name>`: a second with the same name is `… (2)`, the root's own
 *     areas and unsafe characters are never a project's folder, and a rename keeps the folder.
 *  2. Linked to AutoHUB, a project moves under `AutoHUB/` with its files; the database refuses two projects naming
 *     one folder (case-insensitive).
 *  3. The one-time move, on projects planted in the layout before L.14 (`org/<id>/<project>`, `person/<id>/<project>`,
 *     `.app` data folders, builds under `org/<id>/.cc-builds`): the dry run moves nothing and plans every step; the
 *     move puts each project in its readable folder (a linked one under AutoHUB/), merges the data folder into the
 *     brand's one folder, brings the builds to `<root>/.cc-builds`, leaves a foreign `.app` alone and removes the
 *     emptied old folders; a second run finds nothing; the rollback puts every folder and setting back.
 *
 * Negative controls: before the move a legacy project still answers its old folder; the dry run changes nothing on
 * disk or in the database; a run after the move does nothing.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { brand } from '../../../brand/brand.config.ts';
import { projectFolderOf } from '../../../brand/derive.ts';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { projectsRoot } from '../storage/module.ts';
import { folderOfProject, folderSettings } from './folder.ts';
import { latestJournal, moveLinkedProject, moveToReadableFolders, rollBackFolderMove, runFolderMove } from './move.ts';
import { readableFolderName } from './names.ts';

const DATA = projectFolderOf(brand.app);
const OLD_DATA = '.app';

let t: TestServer;
let root: string;

const create = async (name: string): Promise<CodeProject> => {
  const made = await t.request('POST', '/v1/code/projects', { body: { name, source: { kind: 'empty' } } });
  expect(made.statusCode, made.body).toBe(200);
  return made.json<CodeProject>();
};
const folderOf = async (id: string): Promise<string | null> => (await folderSettings(t.handle.db, id)).folder;

beforeAll(async () => {
  t = await testServer({ APP_FOLDER: DATA, PROJECT_FOLDER: DATA });
  root = await projectsRoot(t.built.services);
});
afterAll(async () => t.close());

describe('readable names', () => {
  it('makes one safe folder name', () => {
    expect(readableFolderName('  My   App ')).toBe('My App');
    expect(readableFolderName('a/b\\c:d*e?f"g<h>i|j')).toBe('a b c d e f g h i j');
    expect(readableFolderName('..hidden.')).toBe('hidden');
    expect(readableFolderName('CON')).toBe('CON_');
    expect(readableFolderName('nul.txt')).toBe('nul.txt_');
    expect(readableFolderName('Café ☕ déjà')).toBe('Café déjà');
    expect(readableFolderName('///')).toBe('Project');
    expect(Array.from(readableFolderName('x'.repeat(200)))).toHaveLength(80);
  });
});

describe('a new project', () => {
  it('lives at <root>/<name>, numbered when taken, never in a root area, and keeps its folder on rename', async () => {
    const one = await create('My App');
    const two = await create('my app');
    const area = await create('AutoHUB');
    const scratch = await create('scratch');
    expect(await folderOf(one.id)).toBe('My App');
    expect(await folderOf(two.id)).toBe('my app (2)');
    expect(await folderOf(area.id)).toBe('AutoHUB (2)');
    expect(await folderOf(scratch.id)).toBe('scratch (2)');
    expect(existsSync(path.join(root, 'My App'))).toBe(true);
    expect(await folderOfProject(t.built.services, one.id)).toBe(path.join(root, 'My App'));
    const renamed = await t.request('PATCH', `/v1/code/projects/${one.id}`, { body: { name: 'Renamed' } });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(await folderOf(one.id)).toBe('My App');
  });

  it('moves under AutoHUB/ with its files when linked; two projects never name one folder', async () => {
    const hub = await create('Site Survey');
    await writeFile(path.join(root, 'Site Survey', 'notes.md'), 'kept');
    await t.handle.db
      .$extendTables<{
        app_link_project_jobs: {
          project_id: string;
          launch_site_job_id: string;
          business_id: string;
          linked_by: string;
          linked_at: Date;
        };
      }>()
      .insertInto('app_link_project_jobs')
      .values({
        project_id: hub.id,
        launch_site_job_id: 'job-1',
        business_id: 'biz-1',
        linked_by: 'hub',
        linked_at: new Date(),
      })
      .execute();
    expect(await moveLinkedProject(t.built.services, hub.id)).toBe('AutoHUB/Site Survey');
    expect(await readFile(path.join(root, 'AutoHUB', 'Site Survey', 'notes.md'), 'utf8')).toBe('kept');
    expect(existsSync(path.join(root, 'Site Survey'))).toBe(false);
    // Linked again (already under AutoHUB/): nothing moves.
    expect(await moveLinkedProject(t.built.services, hub.id)).toBeNull();
    const other = await create('Other');
    await expect(
      sql`update project_folder_settings set folder = ${'autohub/site survey'} where project_id = ${other.id}`.execute(
        t.handle.db,
      ),
    ).rejects.toThrow(/UNIQUE/i);
  });
});

describe('the one-time move', () => {
  interface Legacy {
    readonly id: string;
    readonly dir: string;
  }
  const planted: Record<string, Legacy> = {};
  let builds: string;

  async function plant(key: string, name: string, scope: 'org' | 'personal', withData: boolean): Promise<void> {
    const id = randomUUID();
    const now = new Date();
    await t.handle.db
      .$extendTables<{ code_projects: Record<string, unknown> }>()
      .insertInto('code_projects')
      .values({
        id,
        scope,
        org_id: scope === 'org' ? LOCAL_ORG_ID : null,
        owner_id: scope === 'org' ? null : LOCAL_USER_ID,
        created_by: LOCAL_USER_ID,
        name,
        permission_mode: 'ask',
        settings: '{}',
        branch: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
    const dir =
      scope === 'org' ? path.join(root, 'org', LOCAL_ORG_ID, id) : path.join(root, 'person', LOCAL_USER_ID, id);
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await writeFile(path.join(dir, 'src', 'index.ts'), `// ${key}\n`);
    if (withData) {
      await mkdir(path.join(dir, OLD_DATA, 'plans'), { recursive: true });
      await writeFile(path.join(dir, OLD_DATA, 'plans', 'plan.md'), `# ${key}\n`);
    }
    planted[key] = { id, dir };
  }

  beforeAll(async () => {
    await plant('a', 'Legacy', 'org', true);
    await plant('b', 'Legacy', 'org', false);
    await plant('mine', 'Mine', 'personal', true);
    await plant('linked', 'Hub Job', 'org', false);
    await plant('foreign', 'Foreign', 'org', false);
    // A repository of somebody's own with an `.app` folder the app did not make.
    await mkdir(path.join(planted['foreign']?.dir ?? '', OLD_DATA, 'src'), { recursive: true });
    await t.handle.db
      .$extendTables<{ app_link_project_jobs: Record<string, unknown> }>()
      .insertInto('app_link_project_jobs')
      .values({
        project_id: planted['linked']?.id,
        launch_site_job_id: 'job-2',
        business_id: 'biz-1',
        linked_by: 'hub',
        linked_at: new Date(),
      })
      .execute();
    builds = path.join(root, 'org', LOCAL_ORG_ID, '.cc-builds', 'page-1');
    await mkdir(builds, { recursive: true });
    await writeFile(path.join(builds, 'index.html'), '<p>built</p>');
  });

  it('answers the old folder before the move (negative control) and the dry run changes nothing', async () => {
    const a = planted['a'];
    expect(await folderOfProject(t.built.services, a?.id ?? '')).toBe(a?.dir);
    const plan = await moveToReadableFolders(t.built.services, false);
    expect(plan.mode).toBe('dry-run');
    const projects = (plan.journal?.steps ?? []).flatMap((step) =>
      step.kind === 'project' ? [[step.projectId, step.to] as const] : [],
    );
    expect(new Map(projects)).toEqual(
      new Map([
        [planted['a']?.id, 'Legacy'],
        [planted['b']?.id, 'Legacy (2)'],
        [planted['mine']?.id, 'Mine'],
        [planted['linked']?.id, 'AutoHUB/Hub Job'],
        [planted['foreign']?.id, 'Foreign'],
      ]),
    );
    const renames = (plan.journal?.steps ?? []).filter((step) => step.kind === 'rename');
    expect(renames.map((step) => step.why)).toEqual(['data', 'data', 'builds']);
    expect(plan.journal?.left.map((entry) => entry.path)).toEqual([path.join(planted['foreign']?.dir ?? '', OLD_DATA)]);
    expect(plan.file?.endsWith('-plan.json')).toBe(true);
    // Nothing moved, nothing rewritten.
    for (const each of Object.values(planted)) {
      expect(existsSync(each.dir)).toBe(true);
      expect(await folderOf(each.id)).toBeNull();
    }
    expect(existsSync(path.join(root, 'Legacy'))).toBe(false);
    expect(existsSync(builds)).toBe(true);
  });

  it('moves every project, its data folder and the builds, and a second run finds nothing', async () => {
    await runFolderMove(t.built.services);
    const at = (key: string) => folderOfProject(t.built.services, planted[key]?.id ?? '');
    expect(await at('a')).toBe(path.join(root, 'Legacy'));
    expect(await at('b')).toBe(path.join(root, 'Legacy (2)'));
    expect(await at('mine')).toBe(path.join(root, 'Mine'));
    expect(await at('linked')).toBe(path.join(root, 'AutoHUB', 'Hub Job'));
    expect(await readFile(path.join(root, 'Legacy', 'src', 'index.ts'), 'utf8')).toBe('// a\n');
    expect(await readFile(path.join(root, 'Legacy (2)', 'src', 'index.ts'), 'utf8')).toBe('// b\n');
    expect(await readFile(path.join(root, 'Legacy', DATA, 'plans', 'plan.md'), 'utf8')).toBe('# a\n');
    expect(await readFile(path.join(root, 'Mine', DATA, 'plans', 'plan.md'), 'utf8')).toBe('# mine\n');
    expect(existsSync(path.join(root, 'Legacy', OLD_DATA))).toBe(false);
    expect(existsSync(path.join(root, 'Foreign', OLD_DATA, 'src'))).toBe(true);
    expect(existsSync(path.join(root, 'Foreign', DATA))).toBe(false);
    expect(await readFile(path.join(root, '.cc-builds', 'page-1', 'index.html'), 'utf8')).toBe('<p>built</p>');
    expect(existsSync(path.join(root, 'org'))).toBe(false);
    expect(existsSync(path.join(root, 'person'))).toBe(false);
    const found = await latestJournal(root);
    expect(found?.journal.status).toBe('applied');
    expect(await moveToReadableFolders(t.built.services, true)).toMatchObject({ file: null, journal: null });
  });

  it('rolls back from the journal: every folder and setting as before', async () => {
    const found = await latestJournal(root);
    if (found === null) throw new Error('no journal');
    await rollBackFolderMove(t.handle.db, found.file, found.journal, new Date());
    for (const [key, each] of Object.entries(planted)) {
      expect(await folderOf(each.id), key).toBeNull();
      expect(await readFile(path.join(each.dir, 'src', 'index.ts'), 'utf8')).toBe(`// ${key}\n`);
    }
    expect(await readFile(path.join(planted['a']?.dir ?? '', OLD_DATA, 'plans', 'plan.md'), 'utf8')).toBe('# a\n');
    expect(await readFile(path.join(builds, 'index.html'), 'utf8')).toBe('<p>built</p>');
    expect(existsSync(path.join(root, 'Legacy'))).toBe(false);
    expect(existsSync(path.join(root, 'AutoHUB', 'Hub Job'))).toBe(false);
    expect((await latestJournal(root))?.journal.status).toBeUndefined();
  });
});
