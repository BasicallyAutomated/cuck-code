/**
 * Custom assistants on the engine (src/api/contract/agents.ts › Assistant; issue engine-documents-assistants): the
 * Agents tab manages them and a chat picks one (`CodeSession.assistantId`). The engine keeps each assistant its
 * owner's: list, create, change, delete; anyone else's answers `not_found`.
 *
 * Failed before: custom assistants were never built on the engine (404), so a chat's
 * choice named an assistant nothing could read.
 */
import type { LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Assistant, AssistantList } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { assistantsDb } from './store.ts';

const INPUT = {
  name: 'Editor',
  description: 'Tightens prose',
  instructions: 'Answer in plain words, short sentences, no jargon.',
  modelId: null,
  toolIds: [],
  knowledgeBaseIds: [],
};

describe('custom assistants (local mode, sqlite)', () => {
  let t: TestServer;
  const send = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: t.local.accessToken, ...(body === undefined ? {} : { body }) });
  const ok = (response: LightMyRequestResponse): LightMyRequestResponse => {
    expect(response.statusCode, response.body).toBe(200);
    return response;
  };
  const code = (response: LightMyRequestResponse) => response.json<{ error: { code: string } }>().error.code;
  const list = async () => ok(await send('GET', '/v1/assistants')).json<AssistantList>().assistants;

  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  it('creates, lists, changes and deletes the person’s assistants', async () => {
    expect(await list()).toEqual([]);
    const made = ok(await send('POST', '/v1/assistants', INPUT)).json<Assistant>();
    expect(made).toMatchObject(INPUT);
    t.advance(1_000);
    const second = ok(await send('POST', '/v1/assistants', { ...INPUT, name: 'Planner' })).json<Assistant>();
    expect((await list()).map((one) => one.id)).toEqual([made.id, second.id]);

    const changed = ok(
      await send('PATCH', `/v1/assistants/${made.id}`, { instructions: 'Always answer in French.' }),
    ).json<Assistant>();
    expect(changed).toMatchObject({ id: made.id, name: 'Editor', instructions: 'Always answer in French.' });
    expect(changed.updatedAt > made.updatedAt).toBe(true);
    expect((await list()).find((one) => one.id === made.id)?.instructions).toBe('Always answer in French.');

    expect(ok(await send('DELETE', `/v1/assistants/${second.id}`)).json()).toEqual({ id: second.id });
    expect((await list()).map((one) => one.id)).toEqual([made.id]);
    expect(code(await send('DELETE', `/v1/assistants/${second.id}`))).toBe('not_found');
    expect(code(await send('PATCH', '/v1/assistants/not-an-id', { name: 'x' }))).toBe('not_found');
  });

  it('refuses a knowledge base the person does not have, and an empty name', async () => {
    const unknown = await send('POST', '/v1/assistants', { ...INPUT, knowledgeBaseIds: [randomUUID()] });
    expect(code(unknown)).toBe('validation');
    expect((await send('POST', '/v1/assistants', { ...INPUT, name: '' })).statusCode).toBe(400);
  });

  it('keeps an assistant its owner’s: another person’s answers not_found and is never listed', async () => {
    const other = randomUUID();
    const theirs = randomUUID();
    await t.built.services.db
      .insertInto('users' as never)
      .values({ id: other, email: 'y@localhost', email_normalized: 'y@localhost', display_name: 'Y' })
      .execute();
    const now = t.now();
    await assistantsDb(t.built.services.db)
      .insertInto('assistants')
      .values({
        id: theirs,
        org_id: LOCAL_ORG_ID,
        owner_id: other,
        name: 'Not yours',
        description: '',
        instructions: 'secret',
        model_id: null,
        tool_ids: '[]',
        knowledge_base_ids: '[]',
        created_at: now,
        updated_at: now,
      })
      .execute();
    expect((await list()).some((one) => one.id === theirs)).toBe(false);
    expect(code(await send('PATCH', `/v1/assistants/${theirs}`, { name: 'Mine now' }))).toBe('not_found');
    expect(code(await send('DELETE', `/v1/assistants/${theirs}`))).toBe('not_found');
  });
});
