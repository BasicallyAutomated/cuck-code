/**
 * The Code tab's home (src/api/contract/code-home.ts; ./groups.ts, ./pins.ts, ./activity.ts) through the real routes,
 * LOCAL mode (SQLite):
 *  - folders: create (with projects), rename, a name taken without case refused, a project in one folder at a time,
 *    out to the top level, and deleting a folder puts its projects back and deletes none;
 *  - pins of every kind in one list, the newest first: a session pinned the old way (`updateCodeSession`, the
 *    pinned-sessions endpoint still answering), a project and a folder; pinning again keeps the time; a folder's and
 *    a deleted project's pins go with them;
 *  - a project the person cannot see is never placed, pinned or listed (someone else's personal project, planted);
 *  - each card's activity from the session rows.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodePinList,
  CodePinState,
  CodeProject,
  CodeProjectActivityList,
  CodeProjectGroup,
  CodeProjectGroupList,
  CodeSession,
  CursorPage,
  ListPinnedCodeSessionsResult,
} from '../../../src/api/contract/index.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('the code home: folders, pins of every kind, card activity (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let alpha: string;
  let beta: string;
  let gamma: string;
  const someone = randomUUID();
  const theirs = randomUUID();

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-code-home-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const create = (name: string) =>
      call<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } });
    alpha = (await create('Alpha')).id;
    beta = (await create('Beta')).id;
    gamma = (await create('Gamma')).id;
    // Someone else's personal project: the one person can never see it.
    await t.handle.db
      .$extendTables<{ users: Record<string, unknown> }>()
      .insertInto('users')
      .values({
        id: someone,
        email: 'someone@example.test',
        email_normalized: 'someone@example.test',
        display_name: 'S',
      })
      .execute();
    const now = new Date();
    await t.handle.db
      .$extendTables<{ code_projects: Record<string, unknown> }>()
      .insertInto('code_projects')
      .values({
        id: theirs,
        scope: 'personal',
        org_id: null,
        owner_id: someone,
        created_by: someone,
        name: 'Theirs',
        permission_mode: 'ask',
        settings: '{}',
        branch: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }
  const groups = async () => (await call<CodeProjectGroupList>('GET', '/v1/code/project-groups')).groups;
  const place = (projectId: string, groupId: string | null, status = 200) =>
    call<CodeProjectGroupList>('PUT', `/v1/code/project-placements/${projectId}`, { groupId }, status);
  const pins = async () => (await call<CodePinList>('GET', '/v1/code/pins')).pins;
  const pin = async (kind: 'project' | 'group', targetId: string, pinned: boolean, status = 200) => {
    await delay(5); // pins a few milliseconds apart, so "the newest first" has one answer
    return call<CodePinState>('PUT', '/v1/code/pins', { kind, targetId, pinned }, status);
  };
  const describePins = async () =>
    (await pins()).map((one) =>
      one.kind === 'session'
        ? `session:${one.session.title}`
        : one.kind === 'project'
          ? `project:${one.project.name}`
          : `group:${one.group.name}`,
    );

  it('creates, renames and lists folders by name; a name taken without case is refused', async () => {
    expect(await groups()).toEqual([]);
    const client = await call<CodeProjectGroup>('POST', '/v1/code/project-groups', { name: '  Client work ' });
    expect(client).toMatchObject({ name: 'Client work', projectIds: [], pinnedAt: null });
    await call('POST', '/v1/code/project-groups', { name: 'client WORK' }, 409);
    await call('POST', '/v1/code/project-groups', { name: '   ' }, 400);
    const archive = await call<CodeProjectGroup>('POST', '/v1/code/project-groups', { name: 'Zed archive' });
    const renamed = await call<CodeProjectGroup>('PATCH', `/v1/code/project-groups/${archive.id}`, { name: 'Archive' });
    expect(renamed.name).toBe('Archive');
    // Renaming onto another folder's name is refused; onto its own (another case) is not.
    await call('PATCH', `/v1/code/project-groups/${archive.id}`, { name: 'CLIENT work' }, 409);
    await call('PATCH', `/v1/code/project-groups/${archive.id}`, { name: 'ARCHIVE' });
    expect((await groups()).map((group) => group.name)).toEqual(['ARCHIVE', 'Client work']);
    await call('PATCH', `/v1/code/project-groups/${randomUUID()}`, { name: 'Nope' }, 404);
    await call('DELETE', `/v1/code/project-groups/${archive.id}`);
    await call('DELETE', `/v1/code/project-groups/${client.id}`);
  });

  it('keeps a project in one folder at a time, moves it out, and deleting a folder deletes no project', async () => {
    const one = await call<CodeProjectGroup>('POST', '/v1/code/project-groups', {
      name: 'One',
      projectIds: [alpha, beta],
    });
    expect([...one.projectIds].sort()).toEqual([alpha, beta].sort());
    const two = await call<CodeProjectGroup>('POST', '/v1/code/project-groups', { name: 'Two' });
    // Into Two takes it out of One.
    let after = await place(alpha, two.id);
    expect(after.groups.find((g) => g.id === one.id)?.projectIds).toEqual([beta]);
    expect(after.groups.find((g) => g.id === two.id)?.projectIds).toEqual([alpha]);
    // Out to the top level.
    after = await place(alpha, null);
    expect(after.groups.flatMap((g) => g.projectIds)).toEqual([beta]);
    // A folder that is not the person's, or a project that does not exist, is not found.
    await place(gamma, randomUUID(), 404);
    await place(randomUUID(), one.id, 404);
    // Deleting One: Beta is back at the top level, and every project is still there.
    const left = await call<CodeProjectGroupList>('DELETE', `/v1/code/project-groups/${one.id}`);
    expect(left.groups.map((g) => g.name)).toEqual(['Two']);
    expect(left.groups.flatMap((g) => g.projectIds)).toEqual([]);
    const projects = await call<CursorPage<CodeProject>>('GET', '/v1/code/projects?limit=50');
    expect(projects.data.map((p) => p.name).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
    await call('DELETE', `/v1/code/project-groups/${two.id}`);
  });

  it('never places, pins or lists a project the person cannot see', async () => {
    const mine = await call<CodeProjectGroup>('POST', '/v1/code/project-groups', { name: 'Mine' });
    await place(theirs, mine.id, 404);
    await call('POST', '/v1/code/project-groups', { name: 'Grab', projectIds: [theirs] }, 404);
    await pin('project', theirs, true, 404);
    // Planted rows (as if the person had lost access since): left out of the folder and out of the pins.
    await t.handle.db
      .$extendTables<{
        code_project_group_items: Record<string, unknown>;
        code_project_pins: Record<string, unknown>;
      }>()
      .insertInto('code_project_group_items')
      .values({ user_id: LOCAL_USER_ID, project_id: theirs, group_id: mine.id })
      .execute();
    await t.handle.db
      .$extendTables<{ code_project_pins: Record<string, unknown> }>()
      .insertInto('code_project_pins')
      .values({ user_id: LOCAL_USER_ID, project_id: theirs, pinned_at: new Date() })
      .execute();
    expect((await groups()).find((g) => g.id === mine.id)?.projectIds).toEqual([]);
    expect((await pins()).some((one) => one.kind === 'project' && one.project.id === theirs)).toBe(false);
    await call('DELETE', `/v1/code/project-groups/${mine.id}`);
  });

  it('lists pins of every kind, the newest first, with an old session pin still reading', async () => {
    // A session pinned the way it always was (on the session, sessions/0012): the old endpoint still answers it.
    const session = await call<CodeSession>('POST', `/v1/code/projects/${gamma}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
      title: 'gamma work',
    });
    await delay(5);
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { pinned: true });
    const old = await call<ListPinnedCodeSessionsResult>('GET', '/v1/code/sessions/pinned');
    expect(old.sessions.map(({ session: s, projectName }) => [s.title, projectName])).toEqual([
      ['gamma work', 'Gamma'],
    ]);
    expect(await describePins()).toEqual(['session:gamma work']);

    const folder = await call<CodeProjectGroup>('POST', '/v1/code/project-groups', { name: 'Pinned folder' });
    const projectPin = await pin('project', beta, true);
    expect(projectPin.pinnedAt).toEqual(expect.any(String));
    // Pinning again keeps the pin's time.
    expect((await pin('project', beta, true)).pinnedAt).toBe(projectPin.pinnedAt);
    await pin('group', folder.id, true);
    expect(await describePins()).toEqual(['group:Pinned folder', 'project:Beta', 'session:gamma work']);
    const listed = await pins();
    const groupPin = listed.find((one) => one.kind === 'group');
    expect(groupPin?.kind === 'group' ? groupPin.group.pinnedAt : null).toEqual(expect.any(String));
    const sessionPin = listed.find((one) => one.kind === 'session');
    expect(sessionPin?.kind === 'session' ? sessionPin.projectName : undefined).toBe('Gamma');

    // Unpinning a project; deleting a pinned folder takes its pin; a folder of nobody's is not found.
    expect((await pin('project', beta, false)).pinnedAt).toBeNull();
    await call('DELETE', `/v1/code/project-groups/${folder.id}`);
    await pin('group', randomUUID(), true, 404);
    expect(await describePins()).toEqual(['session:gamma work']);
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { pinned: false });
    expect(await pins()).toEqual([]);
  });

  it('drops the pin and the placement of a deleted project with it', async () => {
    const doomed = await call<CodeProject>('POST', '/v1/code/projects', { name: 'Doomed', source: { kind: 'empty' } });
    const folder = await call<CodeProjectGroup>('POST', '/v1/code/project-groups', {
      name: 'Holder',
      projectIds: [doomed.id],
    });
    await pin('project', doomed.id, true);
    expect(await describePins()).toEqual(['project:Doomed']);
    await call('DELETE', `/v1/code/projects/${doomed.id}`);
    expect(await pins()).toEqual([]);
    expect((await groups()).find((g) => g.id === folder.id)?.projectIds).toEqual([]);
    await call('DELETE', `/v1/code/project-groups/${folder.id}`);
  });

  it('says each card’s activity from its sessions’ rows', async () => {
    const before = await call<CodeProjectActivityList>('GET', '/v1/code/project-activity');
    expect(before.projects.find((one) => one.projectId === alpha)).toBeUndefined();
    const started = await call<CodeSession>('POST', `/v1/code/projects/${alpha}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
      title: 'alpha work',
    });
    await call<CodeSession>('POST', `/v1/code/projects/${alpha}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
      title: 'alpha more',
    });
    await call<CodeSession>('PATCH', `/v1/code/sessions/${started.id}`, { status: 'closed' });
    const after = await call<CodeProjectActivityList>('GET', '/v1/code/project-activity');
    const card = after.projects.find((one) => one.projectId === alpha);
    expect(card).toMatchObject({ sessions: 1, running: 0, waiting: 0 });
    expect(card?.lastActivityAt).toEqual(expect.any(String));
    // Someone else's sessions and projects never show.
    expect(after.projects.some((one) => one.projectId === theirs)).toBe(false);
  });
});
