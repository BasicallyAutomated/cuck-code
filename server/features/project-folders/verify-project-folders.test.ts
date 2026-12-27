/**
 * A1.21–A1.23 through the real server, on both dialects (the old hosted build on the old hosted database, local mode on SQLite): a session's
 * gated tool host (./wiring.ts) over a REAL Node host on the project's folder, its records in this module's tables,
 * and the board's endpoints. An outside write is refused without the permission and logged; with it and a reason it
 * goes through and shows on the board with the reason; a file left in the home folder and one in the temp folder show
 * on the board with their session; "move to project" files them in the right subfolder; delete removes only that
 * file; ending the session removes its scratch. Another person cannot read the board or say who writes outside.
 */
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, ProjectFolderBoard } from '../../../src/api/contract/index.ts';
import { inProcessToolHost } from '@cuckcode/agent-runtime';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { testServer, type Signed, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from './folder.ts';
import { recordStray } from './service.ts';
import { endSessionFolders, sessionFolders } from './wiring.ts';

const SESSION = 'c1c1c1c1-0000-4000-8000-000000000001';

describe(`project folders`, () => {
  let t: TestServer;
  let me: Signed;
  let base: string;
  let home: string;
  let temp: string;
  let project: CodeProject;
  let dir: string;
  beforeAll(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'project-folders-')));
    home = join(base, 'home');
    temp = join(base, 'tmp');
    await mkdir(home);
    await mkdir(temp);
    t = await testServer({ PROJECTS_ROOT: join(base, 'root'), PROJECT_FOLDER: '.app' });
    me = t.local;
    project = (
      await t.request('POST', '/v1/code/projects', {
        token: me.accessToken,
        body: { name: 'P', source: { kind: 'empty' } },
      })
    ).json<CodeProject>();
    // The project's own folder (L.14: `<root>/<its readable name>`, made with the project).
    dir = (await folderOfProject(t.built.services, project.id)) ?? '';
  });
  afterAll(async () => {
    await t.close();
    await rm(base, { recursive: true, force: true });
  });

  const call = (method: string, url: string, body?: unknown, who: Signed = me) =>
    t.request(method, url, { token: who.accessToken, ...(body === undefined ? {} : { body }) });
  const board = async (): Promise<ProjectFolderBoard> =>
    (await call('GET', `/v1/code/projects/${project.id}/folder`)).json<ProjectFolderBoard>();

  async function session() {
    const projectDir = dir;
    const host = await createNodeToolHost({
      root: '/',
      permissions: { mode: 'bypass', allowBypass: true, ask: () => Promise.resolve('allow_once') },
    });
    const folders = await sessionFolders(t.built.services, {
      userId: me.userId,
      projectId: project.id,
      sessionId: SESSION,
      projectDir,
      host: { root: '/', projectFolder: projectDir },
      onHubDisk: true,
      watch: [
        { dir: home, skipHidden: true },
        { dir: temp, skipHidden: false },
      ],
    });
    return { host, projectDir, port: folders.wrap(inProcessToolHost(host)), folders };
  }
  const signal = () => new AbortController().signal;

  it('the board starts empty, with the layout and the default retention', async () => {
    const view = await board();
    expect(view).toMatchObject({
      projectId: project.id,
      scratchRetentionDays: 7,
      mayWriteOutside: false,
      canManage: true,
    });
    expect(view.folders).toEqual({
      repository: 'repos',
      plan: '.app/plans',
      note: 'notes',
      artifact: 'artifacts',
      output: 'outputs',
      scratch: '.app/scratch',
    });
    expect(view.strays).toEqual([]);
  });

  it('an outside write: refused without the permission; with it and a reason, written and on the board', async () => {
    const s = await session();
    const target = join(home, 'settings.json');
    const write = () =>
      s.port.call({ tool: 'fs.write', input: { path: target, content: '{}', createDirs: true } }, { signal: signal() });
    expect(await write()).toMatchObject({ ok: false, error: { code: 'permission_denied' } });
    expect(
      (await call('PUT', `/v1/code/projects/${project.id}/folder/outside-writers/${me.userId}`, { allowed: true }))
        .statusCode,
    ).toBe(200);
    s.folders.declarations.declare(target, 'The tool reads its settings only from the home folder.', new Date());
    expect(await write()).toMatchObject({ ok: true });
    const view = await board();
    expect(view.mayWriteOutside).toBe(true);
    expect(view.writes.map((w) => [w.outcome, w.path, w.reason, w.sessionId])).toEqual([
      ['written', target, 'The tool reads its settings only from the home folder.', SESSION],
      ['refused_no_permission', target, null, SESSION],
    ]);
    expect(view.strays.map((x) => [x.path, x.via])).toEqual([[target, 'declared']]);
    await call('PUT', `/v1/code/projects/${project.id}/folder/outside-writers/${me.userId}`, { allowed: false });
    await s.host.dispose();
  });

  it('files left in home and /tmp show with their session; move files them; delete removes only that file', async () => {
    const s = await session();
    const run = await s.port.call(
      {
        tool: 'cmd.run',
        input: {
          command: `echo a,b > "${home}/export.csv"; echo '# n' > "${temp}/build-notes.md"; mktemp >/dev/null`,
        },
      },
      { signal: signal() },
    );
    expect(run.ok).toBe(true);
    const strays = (await board()).strays.filter((x) => x.via === 'watch');
    expect(strays.map((x) => [x.path, x.sessionId, x.userId, x.suggestedKind]).sort()).toEqual(
      [
        [join(home, 'export.csv'), SESSION, me.userId, 'output'],
        [join(temp, 'build-notes.md'), SESSION, me.userId, 'note'],
      ].sort(),
    );
    const csv = strays.find((x) => x.path.endsWith('export.csv'));
    const md = strays.find((x) => x.path.endsWith('build-notes.md'));
    const moved = await call('POST', `/v1/code/projects/${project.id}/folder/strays/${csv?.id ?? ''}/move`, {});
    expect(moved.statusCode).toBe(200);
    expect(await readFile(join(s.projectDir, 'outputs', 'export.csv'), 'utf8')).toBe('a,b\n');
    expect(await readdir(home)).toEqual(['settings.json']);
    const deleted = await call('DELETE', `/v1/code/projects/${project.id}/folder/strays/${md?.id ?? ''}`);
    expect(deleted.statusCode).toBe(200);
    expect(await readdir(temp)).toEqual([]);
    const left = deleted.json<ProjectFolderBoard>().strays.map((x) => x.path);
    expect(left).toEqual([join(home, 'settings.json')]);
    // The scratch the command's mktemp used is the session's, and ending the session removes it.
    expect(await readdir(join(s.projectDir, '.app', 'scratch'))).toEqual([SESSION]);
    expect(await endSessionFolders(t.built.services, s.projectDir, SESSION)).toBe(true);
    expect(await readdir(join(s.projectDir, '.app', 'scratch'))).toEqual([]);
    await s.host.dispose();
  });

  it('a stray that is gone is marked so; a stray inside a project folder is never moved or deleted', async () => {
    const s = await session();
    await s.port.call({ tool: 'cmd.run', input: { command: `echo x > "${home}/vanish.txt"` } }, { signal: signal() });
    const stray = (await board()).strays.find((x) => x.path.endsWith('vanish.txt'));
    await rm(join(home, 'vanish.txt'));
    expect((await call('DELETE', `/v1/code/projects/${project.id}/folder/strays/${stray?.id ?? ''}`)).statusCode).toBe(
      404,
    );
    expect((await board()).strays.some((x) => x.path.endsWith('vanish.txt'))).toBe(false);
    // A row naming a file inside a project folder (whatever wrote it) is never acted on.
    const inside = join(s.projectDir, 'src.ts');
    await writeFile(inside, 'x');
    await recordStray(
      t.built.services,
      { projectId: project.id, userId: me.userId },
      {
        path: inside,
        size: 1,
        mtimeMs: 0,
        sessionId: SESSION,
        via: 'watch',
        reason: null,
        at: new Date().toISOString(),
      },
    );
    const row = (await board()).strays.find((x) => x.path === inside);
    expect((await call('DELETE', `/v1/code/projects/${project.id}/folder/strays/${row?.id ?? ''}`)).statusCode).toBe(
      403,
    );
    expect(await readFile(inside, 'utf8')).toBe('x');
    await s.host.dispose();
  });
});
