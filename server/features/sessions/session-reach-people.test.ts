/**
 * Sessions through their project's reach (accounts phase 3b, 2026-12-04; ./session-access.ts): on the real
 * engine (SQLite) with three people, Alice's sessions (in her personal project, and her projectless chat) are
 * `not_found` to Bob on every route that reads or writes one by its id or lists them by project: the session list,
 * the session, its message pages and one message, a change, its lineage and a fork, its tests-first card. Once Alice
 * shares the project with Bob he reaches its sessions, and loses them again when removed. An admin of this app reaches
 * every project's sessions, never someone else's projectless chat.
 *
 * NEGATIVE CONTROL: the session store alone (no gate) answers Bob's read of Alice's session: the check that holds is the
 * gate, and these routes go through it.
 */
import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeSession } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { ownerOf } from './service.ts';
import { pgSessionStore } from './store.ts';

type Who = 'alice' | 'bob' | 'dave';

const code = (response: LightMyRequestResponse) => response.json<{ error: { code: string } }>().error.code;

describe('sessions are reached through their project (accounts phase 3b)', () => {
  let t: TestServer;
  const people = {} as Record<Who, { readonly id: string; readonly personal: string }>;
  let project: CodeProject;
  let session: CodeSession;
  let chat: CodeSession;
  let container: string;

  const as =
    (who: Who) =>
    (method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> =>
      t.request(method, url, {
        headers: personHeaders(people[who].id, people[who].personal),
        ...(body === undefined ? {} : { body }),
      });

  /** Every route of the session `id` (and of its project `projectId`) as `who`: each one's status code. */
  const statuses = async (who: Who, id: string, projectId: string): Promise<Record<string, number>> => {
    const call = as(who);
    return {
      list: (await call('GET', `/v1/code/projects/${projectId}/sessions?limit=20`)).statusCode,
      session: (await call('GET', `/v1/code/sessions/${id}`)).statusCode,
      messages: (await call('GET', `/v1/code/sessions/${id}/messages?limit=20`)).statusCode,
      lineage: (await call('GET', `/v1/code/sessions/${id}/lineage`)).statusCode,
      testsFirst: (await call('GET', `/v1/code/sessions/${id}/tests-first`)).statusCode,
      rename: (await call('PATCH', `/v1/code/sessions/${id}`, { title: `${who} was here` })).statusCode,
    };
  };
  const everyStatus = (status: number) => ({
    list: status,
    session: status,
    messages: status,
    lineage: status,
    testsFirst: status,
    rename: status,
  });

  beforeAll(async () => {
    t = await testServer();
    const db = t.handle.db;
    for (const who of ['alice', 'bob', 'dave'] as const) {
      const personal = await addOrg(db, `${who} (personal)`, true);
      people[who] = {
        id: await addPerson(db, { name: who, orgs: [{ orgId: personal, role: 'owner' }], admin: who === 'dave' }),
        personal,
      };
    }
    const made = await as('alice')('POST', '/v1/code/projects', {
      name: 'Alice’s',
      scope: 'personal',
      source: { kind: 'empty' },
    });
    expect(made.statusCode, made.body).toBe(200);
    project = made.json<CodeProject>();
    const started = await as('alice')('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
      title: 'alice works',
    });
    expect(started.statusCode, started.body).toBe(200);
    session = started.json<CodeSession>();
    const chatted = await as('alice')('POST', '/v1/code/chats', { title: 'alice thinks' });
    expect(chatted.statusCode, chatted.body).toBe(200);
    chat = chatted.json<CodeSession>();
    container = (
      await pgSessionStore({
        services: t.built.services,
        owner: { userId: people.alice.id, orgId: people.alice.personal },
        newId: randomUUID,
      }).getSession(chat.id)
    )?.projectId as string;
  });
  afterAll(async () => t.close());

  it('the owner reaches her session and her projectless chat on every route', async () => {
    expect(await statuses('alice', session.id, project.id)).toEqual(everyStatus(200));
    expect(await statuses('alice', chat.id, container)).toEqual(everyStatus(200));
  });

  it('a second person gets 404 on another person’s project’s session list, its session and its message pages', async () => {
    expect(await statuses('bob', session.id, project.id)).toEqual(everyStatus(404));
    expect(code(await as('bob')('GET', `/v1/code/sessions/${session.id}/messages/${randomUUID()}`))).toBe('not_found');
    expect(
      code(await as('bob')('POST', `/v1/code/sessions/${session.id}/forks`, { turnId: randomUUID(), stepIndex: null })),
    ).toBe('not_found');
    // Her projectless chat, and her chats container's list, the same.
    expect(await statuses('bob', chat.id, container)).toEqual(everyStatus(404));
    // Nothing he tried changed it.
    const own = (await as('alice')('GET', `/v1/code/sessions/${session.id}`)).json<CodeSession>();
    expect(own.title).toBe('alice was here');
  });

  it('NEGATIVE CONTROL: the session store alone answers Bob’s read; the gate is what refuses it', async () => {
    const bob = await personPrincipal(t.handle.db, people.bob.id, t.now(), people.bob.personal);
    const raw = await pgSessionStore({ services: t.built.services, owner: ownerOf(bob), newId: randomUUID }).getSession(
      session.id,
    );
    expect(raw?.id).toBe(session.id);
  });

  it('sharing the project lets Bob reach its sessions; removing him takes them away at once', async () => {
    const shared = await as('alice')('POST', `/v1/code/projects/${project.id}/members`, { userId: people.bob.id });
    expect(shared.statusCode, shared.body).toBe(200);
    expect(await statuses('bob', session.id, project.id)).toEqual(everyStatus(200));
    const listed = (await as('bob')('GET', `/v1/code/projects/${project.id}/sessions?limit=20`)).json<{
      data: CodeSession[];
    }>();
    expect(listed.data.map((each) => each.id)).toEqual([session.id]);
    // Her projectless chat stays hers.
    expect(await statuses('bob', chat.id, container)).toEqual(everyStatus(404));
    expect((await as('alice')('DELETE', `/v1/code/projects/${project.id}/members/${people.bob.id}`)).statusCode).toBe(
      204,
    );
    expect(await statuses('bob', session.id, project.id)).toEqual(everyStatus(404));
  });

  it('an admin still reaches every project’s sessions, never another person’s projectless chat', async () => {
    expect(await statuses('dave', session.id, project.id)).toEqual(everyStatus(200));
    expect(await statuses('dave', chat.id, container)).toEqual(everyStatus(404));
  });
});
