/**
 * The chat strip follows the view as the projects list does (accounts phase 3c; the walk of 2026-12-04: in an
 * organisation's view it listed the admin's chats in their personal project): a chat is listed where its project is
 * (../code/projects-repo.ts › listedIn), never merely where it may be opened; a projectless chat is in every view.
 * On the real engine (SQLite), for an admin of this app and for someone who is not, both of one organisation.
 */
import type { LightMyRequestResponse } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeSession, ListCodeChatStripResult } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';

type Who = 'admin' | 'alice' | 'bob';

describe('the chat strip follows the view (accounts phase 3c)', () => {
  let t: TestServer;
  let acme: string;
  const people = {} as Record<Who, { readonly id: string; readonly personal: string }>;
  /** Each person's chats: in their personal project, in Acme's project, and with no project. */
  const chats = {} as Record<Who, { readonly personal: string; readonly org: string; readonly projectless: string }>;

  const as =
    (who: Who, account?: string) =>
    async <T>(method: string, url: string, body?: unknown): Promise<T> => {
      const response: LightMyRequestResponse = await t.request(method, url, {
        headers: personHeaders(people[who].id, account ?? people[who].personal),
        ...(body === undefined ? {} : { body }),
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    };
  const page = (who: Who, account?: string): Promise<ListCodeChatStripResult> =>
    as(who, account)<ListCodeChatStripResult>('GET', '/v1/code/chat-strip?limit=100');
  const strip = async (who: Who, account?: string): Promise<string[]> =>
    (await page(who, account)).chats.map((chat) => chat.sessionId);
  /** Bob's chats: one in an Acme project he then cannot see (he leaves Acme), and a projectless one. */
  let bobs: { readonly gone: string; readonly projectless: string };

  beforeAll(async () => {
    t = await testServer();
    const db = t.handle.db;
    acme = await addOrg(db, 'Acme');
    for (const who of ['admin', 'alice'] as const) {
      const personal = await addOrg(db, `${who} (personal)`, true);
      const orgs = [
        { orgId: personal, role: 'owner' as const },
        { orgId: acme, role: 'owner' as const },
      ];
      people[who] = { id: await addPerson(db, { name: who, orgs, admin: who === 'admin' }), personal };
    }
    for (const who of ['admin', 'alice'] as const) {
      const project = (account: string | undefined, scope: 'personal' | 'org') =>
        as(who, account)<CodeProject>('POST', '/v1/code/projects', {
          name: `${who} ${scope}`,
          scope,
          source: { kind: 'empty' },
        });
      const session = async (projectId: string, account?: string) =>
        (
          await as(who, account)<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
            toolHost: 'server',
            permissionMode: 'ask',
            title: `${who} works`,
          })
        ).id;
      const personal = await project(undefined, 'personal');
      const org = await project(acme, 'org');
      chats[who] = {
        personal: await session(personal.id),
        org: await session(org.id, acme),
        projectless: (await as(who)<CodeSession>('POST', '/v1/code/chats', { title: `${who} thinks` })).id,
      };
    }
    const bobsOwn = await addOrg(db, 'bob (personal)', true);
    const bobsOrgs = [
      { orgId: bobsOwn, role: 'owner' as const },
      { orgId: acme, role: 'owner' as const },
    ];
    people.bob = { id: await addPerson(db, { name: 'bob', orgs: bobsOrgs }), personal: bobsOwn };
    const left = await as('bob', acme)<CodeProject>('POST', '/v1/code/projects', {
      name: 'bob org',
      scope: 'org',
      source: { kind: 'empty' },
    });
    const gone = await as('bob', acme)<CodeSession>('POST', `/v1/code/projects/${left.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
      title: 'bob works',
    });
    bobs = {
      gone: gone.id,
      projectless: (await as('bob')<CodeSession>('POST', '/v1/code/chats', { title: 'bob thinks' })).id,
    };
    await sql`delete from org_members where org_id = ${acme} and user_id = ${people.bob.id}`.execute(db);
  });
  afterAll(async () => t.close());

  for (const who of ['alice', 'admin'] as const) {
    it(`${who}: in the organisation's view, its project's chat and the projectless one, not the personal project's`, async () => {
      const listed = await strip(who, acme);
      expect(listed).toContain(chats[who].org);
      expect(listed).toContain(chats[who].projectless);
      expect(listed).not.toContain(chats[who].personal);
    });

    it(`${who}: in the Personal view, the personal project's chat and the projectless one`, async () => {
      const listed = await strip(who);
      expect(listed).toContain(chats[who].personal);
      expect(listed).toContain(chats[who].projectless);
    });
  }

  // The walk of 2026-12-04 (931c873af): "All chats (4)" over 2 listed chats, in either view (the count read them all).
  for (const who of ['alice', 'admin'] as const) {
    it(`${who}: the strip's total counts what the view lists, in the organisation's view and the Personal one`, async () => {
      const inOrg = await page(who, acme);
      expect(inOrg.total).toBe(2);
      expect(inOrg.total).toBe(inOrg.chats.length);
      const inPersonal = await page(who);
      expect(inPersonal.total).toBe(2);
      expect(inPersonal.total).toBe(inPersonal.chats.length);
    });
  }

  it('bob: a chat in a project he can no longer see is neither listed nor counted; his projectless one is', async () => {
    const listed = await page('bob');
    expect(listed.chats.map((chat) => chat.sessionId)).toEqual([bobs.projectless]);
    expect(listed.chats.map((chat) => chat.sessionId)).not.toContain(bobs.gone);
    expect(listed.total).toBe(1);
  });

  it("never lists someone else's chats, in either view", async () => {
    const theirs = Object.values(chats.alice);
    for (const listed of [await strip('admin', acme), await strip('admin')]) {
      expect(listed.filter((id) => theirs.includes(id))).toEqual([]);
    }
  });
});
