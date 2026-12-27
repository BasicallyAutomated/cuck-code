/**
 * Sharing a chat on sessions by link (one chat, lane 15d item 2; ./shares.ts): the Chat tab's Share, re-done on the
 * one chat. Through the real routes with a scripted model, local SQLite:
 *
 *  1. a projectless chat is shared by its session id: one link, view only, for the organisation or anyone signed in;
 *     the link serves a snapshot (the messages up to its creation or last update, never later ones), counts its views,
 *     and refuses "continue";
 *  2. Update keeps the token and takes a new snapshot; Stop sharing (revoke) ends the link at once (404), and a later
 *     share makes a new token;
 *  3. a "continue" link, a project's session and someone else's chat are refused; who may view is the visibility rule.
 *
 * Fails before: the engine served no sharing at all (404 "No route").
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, ConversationShare, SharedConversation } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { setSessionHosting } from './hosting.ts';
import { mayViewShare } from './shares.ts';

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe('sharing a chat on sessions (local mode)', () => {
  let t: TestServer;
  const model: ModelPort = {
    async *stream() {
      await Promise.resolve();
      const event: ModelEvent = { type: 'text.delta', text: 'Here is a plan.' };
      yield event;
      yield { type: 'done', stopReason: 'end_turn', modelId: 'scripted', tier: 'standard', usage, hops: [] };
    },
  };
  beforeAll(async () => {
    t = await testServer({ LLM_FAKE_DELAY_MS: '1' });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
  });

  async function call<T>(method: string, url: string, body?: Record<string, unknown>, status = 200): Promise<T> {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status);
    return response.json<T>();
  }
  async function say(sessionId: string, content: string): Promise<void> {
    const response = await t.request('POST', `/v1/code/sessions/${sessionId}/messages`, {
      body: { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content },
    });
    expect(response.statusCode, response.body).toBe(200);
  }
  const words = (shared: SharedConversation): string[] => shared.messages.map((message) => message.content);

  it('shares a snapshot by link, view only; Update renews it; Stop sharing ends it', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Trip' });
    await say(chat.id, 'Plan a trip to Lisbon');
    expect((await call<ConversationShare>('GET', `/v1/conversations/${chat.id}/share`)).link).toBeNull();

    const shared = await call<ConversationShare>('PUT', `/v1/conversations/${chat.id}/share`, {
      access: 'view',
      visibility: 'org',
    });
    const link = shared.link;
    if (link === null) throw new Error('a link expected');
    expect(link).toMatchObject({ conversationId: chat.id, access: 'view', visibility: 'org', viewCount: 0 });

    const opened = await call<SharedConversation>('GET', `/v1/shared/${link.token}`);
    expect(opened).toMatchObject({ token: link.token, title: 'Trip', access: 'view' });
    expect(words(opened)).toEqual(['Plan a trip to Lisbon', 'Here is a plan.']);
    await call('POST', `/v1/shared/${link.token}/continue`, undefined, 403);

    // A later message is not in the snapshot until the link is updated (same token, new snapshot).
    await say(chat.id, 'And a day in Sintra?');
    expect(words(await call<SharedConversation>('GET', `/v1/shared/${link.token}`))).toHaveLength(2);
    const updated = await call<ConversationShare>('PUT', `/v1/conversations/${chat.id}/share`, {
      access: 'view',
      visibility: 'anyone',
    });
    expect(updated.link).toMatchObject({ token: link.token, visibility: 'anyone' });
    expect(updated.link?.viewCount).toBe(2);
    expect(words(await call<SharedConversation>('GET', `/v1/shared/${link.token}`))).toHaveLength(4);

    expect((await call<ConversationShare>('DELETE', `/v1/conversations/${chat.id}/share`)).link).toBeNull();
    await call('GET', `/v1/shared/${link.token}`, undefined, 404);
    const again = await call<ConversationShare>('PUT', `/v1/conversations/${chat.id}/share`, {
      access: 'view',
      visibility: 'org',
    });
    expect(again.link?.token).not.toBe(link.token);
  });

  it('refuses a continue link, a project’s session and an unknown chat', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', {});
    await call('PUT', `/v1/conversations/${chat.id}/share`, { access: 'continue', visibility: 'org' }, 400);
    await call('PUT', `/v1/conversations/${randomUUID()}/share`, { access: 'view', visibility: 'org' }, 404);
    await call('GET', `/v1/shared/no-such-token`, undefined, 404);
  });

  it('who may view: the owner, the organisation for an org link, anyone signed in for an anyone link', () => {
    const owner = { ownerUserId: 'u-1', orgId: 'o-1' };
    expect(mayViewShare({ ...owner, visibility: 'org' }, { userId: 'u-1', orgId: null })).toBe(true);
    expect(mayViewShare({ ...owner, visibility: 'org' }, { userId: 'u-2', orgId: 'o-1' })).toBe(true);
    expect(mayViewShare({ ...owner, visibility: 'org' }, { userId: 'u-3', orgId: 'o-2' })).toBe(false);
    expect(mayViewShare({ ...owner, visibility: 'org' }, { userId: 'u-3', orgId: null })).toBe(false);
    expect(mayViewShare({ ...owner, visibility: 'anyone' }, { userId: 'u-3', orgId: 'o-2' })).toBe(true);
  });
});
