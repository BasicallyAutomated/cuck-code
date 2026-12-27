/**
 * Messenger mode's mock behaviour (src/api/worker/mock/messaging.ts and the simulation of other people): the kinds of
 * conversations and their lists, opening a direct conversation, posting (idempotent, in threads), reactions, edits,
 * deletes, read markers, audio, and what the others do after a post (delivered, read, typing, an answer, a
 * notification). Also the offline simulation.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiEvent } from '../../../../src/api/contract/index.ts';
import { MESSENGER_ANSWERS, MESSENGER_IDS, MESSENGER_THREAD_ROOT } from '../../../../src/mocks/messaging.mock.ts';
import { MOCK_ME } from '../../../../src/mocks/people.mock.ts';
import { backend, ctx, data, disposeMockBackends, failure, walk } from '../../api/mock-harness.ts';

afterEach(disposeMockBackends);

const post = (content: string, extra: Partial<{ threadId: string; replyToId: string }> = {}, id = 'c-1') => ({
  clientMessageId: id,
  content,
  ...extra,
});

/** Lets the paced simulation run (latency 0: every wait is a macrotask). */
const tick = async (rounds = 12) => {
  for (let round = 0; round < rounds; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('messaging (MockBackend)', () => {
  it('lists conversations by kind: messenger kinds apart from the assistant ones', async () => {
    const api = backend();
    const messenger = await walk((query) => api.listConversations({ ...query, kind: 'messenger' }, ctx()));
    expect(messenger.map((conversation) => conversation.kind).every((kind) => kind !== 'assistant')).toBe(true);
    expect(new Set(messenger.map((conversation) => conversation.id))).toEqual(new Set(Object.values(MESSENGER_IDS)));
    const assistant = await walk((query) => api.listConversations({ ...query, kind: 'assistant' }, ctx()));
    expect(assistant.every((conversation) => conversation.kind === 'assistant')).toBe(true);
    const channels = await api.listConversations({ limit: 10, kind: 'channel' }, ctx());
    expect(channels.data.map((conversation) => conversation.title).sort()).toEqual(['general', 'releases']);
  });

  it('serves authored timelines with unread counts, quotes, reactions and a voice message', async () => {
    const api = backend();
    const alex = await api.getConversation(MESSENGER_IDS.alex, ctx());
    expect(alex).toMatchObject({ kind: 'direct', unreadCount: 2 });
    const page = await api.listMessages(MESSENGER_IDS.alex, { limit: 20 }, ctx());
    expect(page.data).toHaveLength(alex.messageCount);
    expect(page.data.some((message) => message.replyToId !== undefined)).toBe(true);
    const priya = await api.listMessages(MESSENGER_IDS.priya, { limit: 20 }, ctx());
    const voice = priya.data.at(-1)?.parts?.find((part) => part.type === 'attachment');
    expect(voice?.type === 'attachment' && voice.attachment.mimeType).toBe('audio/wav');
    const audio = await api.fetchAudio(voice?.type === 'attachment' ? voice.attachment.id : '', ctx());
    expect(audio.type).toBe('audio/wav');
    expect(audio.size).toBeGreaterThan(14 * 8000);
  });

  it("plays an uploaded recording's own bytes, not a generated clip", async () => {
    const api = backend();
    const recording = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])], { type: 'audio/webm;codecs=opus' });
    const outcome = await api.startUpload(
      { uploadId: 'upload-voice', file: recording, name: 'Voice message.webm', mimeType: 'audio/webm' },
      { signal: new AbortController().signal, onProgress: () => undefined },
    );
    if (outcome.kind !== 'completed') throw new Error(`upload ${outcome.kind}`);
    const audio = await api.fetchAudio(outcome.attachment.id, ctx());
    expect(audio.type).toBe('audio/webm');
    expect(new Uint8Array(await audio.arrayBuffer())).toEqual(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]));
    // A file that is not audio is not kept for playback.
    const text = await api.startUpload(
      { uploadId: 'upload-text', file: new Blob(['notes']), name: 'notes.txt', mimeType: 'text/plain' },
      { signal: new AbortController().signal, onProgress: () => undefined },
    );
    if (text.kind !== 'completed') throw new Error(`upload ${text.kind}`);
    expect((await api.fetchAudio(text.attachment.id, ctx())).type).not.toBe('text/plain');
  });

  it('opens the existing direct conversation instead of starting another', async () => {
    const api = backend();
    const opened = await api.createConversation({ kind: 'direct', participantIds: ['person-alex'] }, ctx());
    expect(opened.id).toBe(MESSENGER_IDS.alex);
    const fresh = await api.createConversation({ kind: 'direct', participantIds: ['person-mateo'] }, ctx());
    expect(fresh).toMatchObject({ kind: 'direct', title: 'Mateo García', messageCount: 0 });
    const again = await api.createConversation({ kind: 'direct', participantIds: ['person-mateo'] }, ctx());
    expect(again.id).toBe(fresh.id);
    const group = await api.createConversation(
      { kind: 'group', participantIds: ['person-sam', 'person-mateo'], title: 'Offsite' },
      ctx(),
    );
    expect(group.participants.map((person) => person.id)).toEqual([MOCK_ME.id, 'person-sam', 'person-mateo']);
  });

  it('contacts: everyone the user can message, A → Z when reversed, searchable by name', async () => {
    const api = backend();
    const all = (await walk((query) => api.listContacts(query, ctx()), 5))
      .toReversed()
      .map((person) => person.displayName);
    expect(all).toEqual(all.toSorted((a, b) => a.localeCompare(b)));
    expect(all).not.toContain(MOCK_ME.displayName);
    expect(all).toContain('Aiko Tanaka');
    const found = await api.listContacts({ limit: 10, q: 'MATEO' }, ctx());
    expect(found.data.map((person) => person.displayName)).toEqual(['Mateo García']);
  });

  it('posts are idempotent on their client id; writing marks the conversation read', async () => {
    const api = backend();
    const first = await api.postMessage(MESSENGER_IDS.alex, post('Yes please'), ctx());
    const retried = await api.postMessage(MESSENGER_IDS.alex, post('Yes please'), ctx());
    expect(retried).toEqual(first);
    expect(first).toMatchObject({ clientMessageId: 'c-1', position: 9, author: { kind: 'user', id: MOCK_ME.id } });
    expect(await api.getConversation(MESSENGER_IDS.alex, ctx())).toMatchObject({
      messageCount: 9,
      unreadCount: 0,
      lastReadMessageId: first.id,
    });
    expect(await failure(api.postMessage(MESSENGER_IDS.alex, post('  ', {}, 'c-2'), ctx()))).toEqual(
      data.errors.emptyContent.error,
    );
    expect(await failure(api.postMessage('conv-welcome', post('Hi', {}, 'c-3'), ctx()))).toEqual(
      data.messaging.errors.notMessenger.error,
    );
  });

  it('replies in a thread: listed with the thread, counted on the root', async () => {
    const events: ApiEvent[] = [];
    const api = backend({ events: (event) => events.push(event) });
    api.setRealtime(true);
    await tick();
    const before = (await api.listThreadReplies(MESSENGER_IDS.general, MESSENGER_THREAD_ROOT, { limit: 50 }, ctx()))
      .data;
    const reply = await api.postMessage(
      MESSENGER_IDS.general,
      post('I will bring slides', { threadId: MESSENGER_THREAD_ROOT }),
      ctx(),
    );
    expect(reply).toMatchObject({ threadId: MESSENGER_THREAD_ROOT, position: before.length + 1 });
    const after = await api.listThreadReplies(MESSENGER_IDS.general, MESSENGER_THREAD_ROOT, { limit: 50 }, ctx());
    expect(after.data.at(-1)?.id).toBe(reply.id);
    const root = events.find(
      (event): event is Extract<ApiEvent, { type: 'message.updated' }> =>
        event.type === 'message.updated' && event.message.id === MESSENGER_THREAD_ROOT,
    );
    expect(root?.message.thread?.replyCount).toBe(before.length + 1);
    // The conversation's own timeline did not grow.
    expect((await api.getConversation(MESSENGER_IDS.general, ctx())).messageCount).toBe(6);
  });

  it('reactions toggle the user’s own and summarize everyone’s', async () => {
    const api = backend();
    const id = `${MESSENGER_IDS.general}-m3`;
    const added = await api.setReaction(MESSENGER_IDS.general, id, { emoji: '👍', reacted: true }, ctx());
    expect(added.reactions[0]).toEqual({ emoji: '👍', count: 5, reactedByMe: true });
    const removed = await api.setReaction(MESSENGER_IDS.general, id, { emoji: '👍', reacted: false }, ctx());
    expect(removed.reactions[0]).toEqual({ emoji: '👍', count: 4, reactedByMe: false });
    const page = await api.listMessages(MESSENGER_IDS.general, { limit: 20 }, ctx());
    expect(page.data.find((message) => message.id === id)?.reactions).toEqual(removed.reactions);
  });

  it('edits and deletes only the user’s own messages; a delete leaves a tombstone', async () => {
    const api = backend();
    const mine = `${MESSENGER_IDS.alex}-m6`;
    const edited = await api.updateMessage(MESSENGER_IDS.alex, mine, { content: 'Ship it!' }, ctx());
    expect(edited).toMatchObject({ content: 'Ship it!' });
    expect(edited.editedAt).toBeDefined();
    expect(
      await failure(api.updateMessage(MESSENGER_IDS.alex, `${MESSENGER_IDS.alex}-m1`, { content: 'x' }, ctx())),
    ).toEqual(data.messaging.errors.notYours.error);
    const deleted = await api.deleteMessage(MESSENGER_IDS.alex, mine, ctx());
    expect(deleted.messageId).toBe(mine);
    const page = await api.listMessages(MESSENGER_IDS.alex, { limit: 20 }, ctx());
    const tombstone = page.data.find((message) => message.id === mine);
    if (!tombstone) throw new Error('the deleted message is gone');
    expect(tombstone).toMatchObject({ content: '', deletedAt: deleted.deletedAt });
    expect(tombstone.reactions).toBeUndefined();
  });

  it('read markers: the user’s clears the unread count and never moves back; others’ are listed', async () => {
    const api = backend();
    const state = await api.markConversationRead(MESSENGER_IDS.alex, { messageId: `${MESSENGER_IDS.alex}-m8` }, ctx());
    expect(state).toEqual({
      conversationId: MESSENGER_IDS.alex,
      lastReadMessageId: `${MESSENGER_IDS.alex}-m8`,
      unreadCount: 0,
    });
    const back = await api.markConversationRead(MESSENGER_IDS.alex, { messageId: `${MESSENGER_IDS.alex}-m2` }, ctx());
    expect(back.lastReadMessageId).toBe(`${MESSENGER_IDS.alex}-m8`);
    const markers = await api.listReadMarkers(MESSENGER_IDS.designCrit, ctx());
    expect(markers.markers.map((marker) => marker.personId).sort()).toEqual([
      'person-alex',
      'person-jordan',
      'person-sam',
    ]);
    const participants = await api.listParticipants(MESSENGER_IDS.general, { limit: 100 }, ctx());
    expect(participants.data).toHaveLength(11);
  });

  it('after a post the others deliver, read, type and answer; an unread answer notifies', async () => {
    const events: ApiEvent[] = [];
    const api = backend({ events: (event) => events.push(event) });
    api.setRealtime(true);
    await tick();
    const sent = await api.postMessage(MESSENGER_IDS.alex, post('Backport it please'), ctx());
    await tick(40);
    const types = events.filter((event) => event.type !== 'realtime.status').map((event) => event.type);
    expect(types).toEqual([
      'conversation.updated',
      'delivered',
      'read',
      'typing',
      'typing',
      'message.created',
      'conversation.updated',
      'notification.created',
    ]);
    expect(events).toContainEqual({
      type: 'read',
      conversationId: MESSENGER_IDS.alex,
      personId: 'person-alex',
      messageId: sent.id,
    });
    const answer = events.find((event) => event.type === 'message.created');
    expect(answer).toMatchObject({ message: { content: MESSENGER_ANSWERS[0], author: { id: 'person-alex' } } });
    expect((await api.getNotificationCount(ctx())).unreadCount).toBe(3);
    const markers = await api.listReadMarkers(MESSENGER_IDS.alex, ctx());
    expect(markers.markers[0]?.readMessageId).not.toBe(`${MESSENGER_IDS.alex}-m5`);
  });

  it('offline: requests fail with network and the connection reconnects; back online it resyncs', async () => {
    const events: ApiEvent[] = [];
    const api = backend({ events: (event) => events.push(event) });
    api.setRealtime(true);
    await tick();
    await api.simulateConnection(false);
    expect(events.at(-1)).toEqual({ type: 'realtime.status', status: 'reconnecting' });
    expect(await failure(api.postMessage(MESSENGER_IDS.alex, post('Hi'), ctx()))).toEqual(
      data.messaging.errors.offline.error,
    );
    await api.simulateConnection(true);
    expect(events.slice(-2)).toEqual([{ type: 'realtime.status', status: 'open' }, { type: 'realtime.resync' }]);
    await expect(api.postMessage(MESSENGER_IDS.alex, post('Hi'), ctx())).resolves.toMatchObject({ content: 'Hi' });
  });
});
