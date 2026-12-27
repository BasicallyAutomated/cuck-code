/**
 * A project's members over HTTP on the real engine (SQLite), accounts phase 3a (2026-12-04; ported from the
 * archived A1.3 proof): list, add (by a picked person's id or by address), the people a manager may pick, remove.
 * Any project may be shared, a personal one too; a member opens it and works in it, and never manages it.
 *
 * Negative controls: a caller outside the project gets `not_found` on every endpoint (never `forbidden`: the project's
 * existence is not confirmed); a member gets `forbidden` adding or removing someone else, changing or deleting the
 * project and listing the people to pick; an unknown, disabled or malformed person is refused; a removed member, or
 * one who left, loses the project at once.
 */
import type { LightMyRequestResponse } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeProjectMemberList, ShareablePeopleList } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { openForCode } from './workspace.ts';

const code = (response: LightMyRequestResponse) => response.json<{ error: { code: string } }>().error.code;

type Who = 'alice' | 'bob' | 'carol' | 'dave' | 'erin';

describe('code project members over HTTP (accounts phase 3a)', () => {
  let t: TestServer;
  let acme: string;
  const people = {} as Record<Who, { readonly id: string; readonly personal: string }>;
  let project: CodeProject;
  let personal: CodeProject;

  const as =
    (who: Who, account?: string) =>
    (method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> =>
      t.request(method, url, {
        headers: personHeaders(people[who].id, account ?? people[who].personal),
        ...(body === undefined ? {} : { body }),
      });
  const members = (id = project.id) => `/v1/code/projects/${id}/members`;
  const shareable = (id = project.id) => `/v1/code/projects/${id}/shareable-people`;

  beforeAll(async () => {
    t = await testServer();
    const db = t.handle.db;
    acme = await addOrg(db, 'Acme');
    const names: Record<Who, string> = { alice: 'Alice', bob: 'Bob', carol: 'Carol', dave: 'Dave', erin: 'Erin' };
    for (const who of Object.keys(names) as Who[]) {
      const own = await addOrg(db, `${names[who]} (personal)`, true);
      const orgs: { orgId: string; role: 'owner' }[] = [{ orgId: own, role: 'owner' }];
      if (who === 'alice') orgs.push({ orgId: acme, role: 'owner' });
      const id = await addPerson(db, { name: names[who], orgs });
      const email = `${who}@example.com`;
      await sql`update users set email = ${email}, email_normalized = ${email} where id = ${id}`.execute(db);
      people[who] = { id, personal: own };
    }
    // Erin is disabled: never added, never offered.
    await sql`update users set disabled_at = ${t.now().toISOString()} where id = ${people.erin.id}`.execute(db);
    project = (
      await as('alice', acme)('POST', '/v1/code/projects', { name: 'Shared', scope: 'org', source: { kind: 'empty' } })
    ).json<CodeProject>();
    personal = (
      await as('alice')('POST', '/v1/code/projects', { name: 'Mine', scope: 'personal', source: { kind: 'empty' } })
    ).json<CodeProject>();
    expect(personal.scope).toBe('personal');
  });
  afterAll(async () => t.close());

  it('lists none at first, for a manager who may change them; a personal project takes members too', async () => {
    const list = await as('alice', acme)('GET', members());
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json<CodeProjectMemberList>()).toEqual({
      projectId: project.id,
      // Whose it is (accounts phase 3c): the organisation of an organisation's project, the person of a personal one.
      owner: { id: acme, name: 'Acme' },
      members: [],
      canManage: true,
      acceptsMembers: true,
      viewerId: people.alice.id,
    });
    expect((await as('alice')('GET', members(personal.id))).json<CodeProjectMemberList>()).toMatchObject({
      owner: { id: people.alice.id, name: 'Alice' },
      members: [],
      canManage: true,
      acceptsMembers: true,
    });
  });

  it('answers not_found to a caller outside the project, on every endpoint (never forbidden)', async () => {
    for (const id of [project.id, personal.id]) {
      expect(code(await as('carol')('GET', members(id)))).toBe('not_found');
      expect(code(await as('carol')('POST', members(id), { email: 'dave@example.com' }))).toBe('not_found');
      expect(code(await as('carol')('POST', members(id), { userId: people.dave.id }))).toBe('not_found');
      expect(code(await as('carol')('DELETE', `${members(id)}/${people.alice.id}`))).toBe('not_found');
      expect(code(await as('carol')('GET', shareable(id)))).toBe('not_found');
    }
    // An id that is no project, and a malformed one, the same.
    expect(code(await as('alice')('GET', members('00000000-0000-4000-8000-000000000000')))).toBe('not_found');
    expect(code(await as('alice')('GET', members('not-a-uuid')))).toBe('not_found');
  });

  it('offers its manager every enabled person but the owner and the members, without being an admin', async () => {
    const offered = await as('alice')('GET', shareable(personal.id));
    expect(offered.statusCode, offered.body).toBe(200);
    const list = offered.json<ShareablePeopleList>();
    expect(list.projectId).toBe(personal.id);
    const names = list.people.map((person) => person.displayName);
    expect(names).toEqual(expect.arrayContaining(['Bob', 'Carol', 'Dave']));
    // Not the owner herself, not a disabled person; each with their address.
    expect(names).not.toContain('Alice');
    expect(names).not.toContain('Erin');
    expect(list.people.find((person) => person.displayName === 'Bob')).toEqual({
      userId: people.bob.id,
      displayName: 'Bob',
      email: 'bob@example.com',
    });
  });

  it('adds a person from another organisation by a messy address; twice is once; they then see the project', async () => {
    expect(code(await as('bob')('GET', `/v1/code/projects/${project.id}`))).toBe('not_found');
    const added = await as('alice', acme)('POST', members(), { email: '  BOB@example.com ' });
    expect(added.statusCode, added.body).toBe(200);
    expect(added.json<CodeProjectMemberList>().members.map((m) => [m.userId, m.displayName])).toEqual([
      [people.bob.id, 'Bob'],
    ]);
    expect(
      (await as('alice', acme)('POST', members(), { email: 'bob@example.com' })).json<CodeProjectMemberList>().members,
    ).toHaveLength(1);
    expect(
      (await as('alice', acme)('POST', members(), { userId: people.bob.id })).json<CodeProjectMemberList>().members,
    ).toHaveLength(1);
    expect((await as('bob')('GET', `/v1/code/projects/${project.id}`)).statusCode).toBe(200);
    const seen = (await as('bob')('GET', members())).json<CodeProjectMemberList>();
    expect(seen.members.map((m) => m.displayName)).toEqual(['Bob']);
    expect(seen.canManage).toBe(false);
    // A member is no longer offered.
    const offered = (await as('alice', acme)('GET', shareable())).json<ShareablePeopleList>();
    expect(offered.people.map((person) => person.userId)).not.toContain(people.bob.id);
  });

  it('a member of a shared personal project opens and works in it but can’t manage it or add members', async () => {
    const added = await as('alice')('POST', members(personal.id), { userId: people.carol.id });
    expect(added.statusCode, added.body).toBe(200);
    expect(added.json<CodeProjectMemberList>().members.map((m) => m.userId)).toEqual([people.carol.id]);
    // Opens it, and works in it: a session starts there (the work right), and the workspace opens for work.
    expect((await as('carol')('GET', `/v1/code/projects/${personal.id}`)).statusCode).toBe(200);
    const session = await as('carol')('POST', `/v1/code/projects/${personal.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
      title: 'carol works here',
    });
    expect(session.statusCode, session.body).toBe(200);
    const carol = await personPrincipal(t.handle.db, people.carol.id, t.now(), people.carol.personal);
    await expect(openForCode(t.handle.db, t.built.services, carol, personal.id, 'work')).resolves.toMatchObject({
      id: personal.id,
    });
    // Never manages it: no change, no delete, no members added or removed, no people to pick.
    expect(code(await as('carol')('PATCH', `/v1/code/projects/${personal.id}`, { name: 'Taken' }))).toBe('forbidden');
    expect(code(await as('carol')('DELETE', `/v1/code/projects/${personal.id}`))).toBe('forbidden');
    expect(code(await as('carol')('POST', members(personal.id), { userId: people.dave.id }))).toBe('forbidden');
    expect(code(await as('carol')('POST', members(personal.id), { email: 'dave@example.com' }))).toBe('forbidden');
    expect(code(await as('carol')('GET', shareable(personal.id)))).toBe('forbidden');
    const list = (await as('carol')('GET', members(personal.id))).json<CodeProjectMemberList>();
    expect(list).toMatchObject({ canManage: false, viewerId: people.carol.id });
    expect((await as('alice')('GET', `/v1/code/projects/${personal.id}`)).json<CodeProject>().name).toBe('Mine');
  });

  it('refuses a member adding or removing someone else; nothing changes', async () => {
    expect(code(await as('bob')('POST', members(), { email: 'carol@example.com' }))).toBe('forbidden');
    expect((await as('alice', acme)('POST', members(), { userId: people.dave.id })).statusCode).toBe(200);
    expect(code(await as('bob')('DELETE', `${members()}/${people.dave.id}`))).toBe('forbidden');
    const list = (await as('alice', acme)('GET', members())).json<CodeProjectMemberList>();
    expect(list.members.map((m) => m.userId).sort()).toEqual([people.bob.id, people.dave.id].sort());
    expect(code(await as('carol')('GET', `/v1/code/projects/${project.id}`))).toBe('not_found');
  });

  it('refuses an unknown address or id, a disabled person, a malformed body and the owner herself', async () => {
    expect(code(await as('alice')('POST', members(personal.id), { email: 'nobody@example.com' }))).toBe('not_found');
    expect(
      code(await as('alice')('POST', members(personal.id), { userId: '00000000-0000-4000-8000-0000000000ee' })),
    ).toBe('not_found');
    expect(code(await as('alice')('POST', members(personal.id), { userId: people.erin.id }))).toBe('not_found');
    expect(code(await as('alice')('POST', members(personal.id), { email: 'erin@example.com' }))).toBe('not_found');
    expect(code(await as('alice')('POST', members(personal.id), { email: 'not an address' }))).toBe('validation');
    expect(code(await as('alice')('POST', members(personal.id), {}))).toBe('validation');
    expect(
      code(await as('alice')('POST', members(personal.id), { email: 'bob@example.com', userId: people.bob.id })),
    ).toBe('validation');
    expect(code(await as('alice')('POST', members(personal.id), { userId: people.alice.id }))).toBe('validation');
    const list = (await as('alice')('GET', members(personal.id))).json<CodeProjectMemberList>();
    expect(list.members.map((m) => m.userId)).toEqual([people.carol.id]);
  });

  it('a removed member loses the project at once; a member may leave by themselves', async () => {
    expect((await as('alice', acme)('DELETE', `${members()}/${people.bob.id}`)).statusCode).toBe(204);
    expect(code(await as('bob')('GET', `/v1/code/projects/${project.id}`))).toBe('not_found');
    expect(code(await as('bob')('GET', members()))).toBe('not_found');
    // Dave leaves by himself (no manage right needed), and is out the same way.
    expect((await as('dave')('DELETE', `${members()}/${people.dave.id}`)).statusCode).toBe(204);
    expect(code(await as('dave')('GET', `/v1/code/projects/${project.id}`))).toBe('not_found');
    expect((await as('alice', acme)('GET', members())).json<CodeProjectMemberList>().members).toEqual([]);
    // Carol leaves the personal project: out at once, no longer listed in her Personal view.
    expect((await as('carol')('DELETE', `${members(personal.id)}/${people.carol.id}`)).statusCode).toBe(204);
    expect(code(await as('carol')('GET', `/v1/code/projects/${personal.id}`))).toBe('not_found');
    expect(code(await as('alice')('DELETE', `${members()}/not-a-uuid`))).toBe('not_found');
  });
});
