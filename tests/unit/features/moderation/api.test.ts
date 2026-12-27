/**
 * The trust and safety mock fragment: a report lands in the reporter's list and in the moderation queue (a new case,
 * or the target's open one), "also block" blocks the author, blocks and mutes round-trip, the queue filters and
 * pages, actions close cases, tell the reporter and land in the audit log, and the server's rules (reasons per
 * target, required details, closed cases, the `moderation.review` permission) answer errors. Over HTTP the routes
 * have the contract's methods, paths and bodies. The classifier stand-in (`withSafety`) flags replies.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Message } from '../../../../src/api/contract/index.ts';
import { withSafety } from '../../../../src/api/worker/mock/moderation.ts';
import { MESSENGER_IDS } from '../../../../src/mocks/messaging.mock.ts';
import { MODERATION_PEOPLE } from '../../../../src/mocks/moderation.mock.ts';
import { backend, disposeMockBackends, failure, walk } from '../../api/mock-harness.ts';
import * as http from '../../api/http-harness.ts';

afterEach(disposeMockBackends);

async function firstMessageOf(api: ReturnType<typeof backend>, conversationId: string) {
  const page = await api.listMessages(conversationId, { limit: 20 });
  const message = page.data.find(
    (each) => each.author?.kind === 'user' && each.author.id === MODERATION_PEOPLE.alex.id,
  );
  if (message === undefined) throw new Error('seed changed: no message by Alex');
  return message;
}

describe('moderation mock', () => {
  it('a report is listed for its reporter and opens a case with the conversation around it', async () => {
    const api = backend();
    const message = await firstMessageOf(api, MESSENGER_IDS.alex);
    const report = await api.createReport({
      target: { kind: 'message', id: message.id, conversationId: MESSENGER_IDS.alex },
      reason: 'harassment',
      details: 'Rude.',
      alsoBlock: false,
    });
    expect(report).toMatchObject({ status: 'received', outcome: null, reason: 'harassment' });
    expect(report.targetLabel.length).toBeGreaterThan(0);
    const mine = await walk((query) => api.listMyReports(query));
    expect(mine.at(-1)?.id).toBe(report.id);

    const cases = await walk((query) => api.listModerationCases({ ...query, status: 'open' }));
    const opened = cases.find((each) => each.target.id === message.id);
    expect(opened).toMatchObject({ severity: 'high', reportCount: 1, subject: { id: MODERATION_PEOPLE.alex.id } });
    if (opened === undefined) return;
    const detail = await api.getModerationCase(opened.id);
    expect(detail.context.some((each) => each.reported && each.id === message.id)).toBe(true);
    expect(detail.context.length).toBeGreaterThan(1);
    expect(detail.reports).toHaveLength(1);
  });

  it('reporting a target with an open case adds to it; "also block" blocks the author', async () => {
    const api = backend();
    const message = await firstMessageOf(api, MESSENGER_IDS.alex);
    const target = { kind: 'message' as const, id: message.id, conversationId: MESSENGER_IDS.alex };
    await api.createReport({ target, reason: 'spam', details: '', alsoBlock: false });
    await api.createReport({ target, reason: 'hate', details: '', alsoBlock: true });
    const cases = await walk((query) => api.listModerationCases(query));
    const same = cases.filter((each) => each.target.id === message.id);
    expect(same).toHaveLength(1);
    expect(same[0]?.severity).toBe('high');
    // The same target twice is one report for its reporter (updated).
    const mine = await walk((query) => api.listMyReports(query));
    expect(mine.filter((each) => each.target.id === message.id)).toHaveLength(1);
    const { blocks } = await api.listBlockedPeople();
    expect(blocks.map((each) => each.personId)).toContain(MODERATION_PEOPLE.alex.id);
  });

  it('refuses a reason that does not apply, and "other" without details', async () => {
    const api = backend();
    const file = { kind: 'file' as const, id: 'file-1' };
    expect(
      (await failure(api.createReport({ target: file, reason: 'impersonation', details: '', alsoBlock: false }))).code,
    ).toBe('validation');
    expect(
      (await failure(api.createReport({ target: file, reason: 'nope', details: '', alsoBlock: false }))).code,
    ).toBe('validation');
    expect(
      (await failure(api.createReport({ target: file, reason: 'other', details: ' ', alsoBlock: false }))).code,
    ).toBe('validation');
  });

  it('blocks and unblocks; mutes and unmutes (muting twice keeps one mute)', async () => {
    const api = backend();
    const blocked = await api.blockPerson({ personId: MODERATION_PEOPLE.sam.id });
    expect(blocked.displayName).toBe(MODERATION_PEOPLE.sam.displayName);
    expect((await api.listBlockedPeople()).blocks[0]?.personId).toBe(MODERATION_PEOPLE.sam.id);
    await api.unblockPerson(MODERATION_PEOPLE.sam.id);
    expect((await api.listBlockedPeople()).blocks.map((each) => each.personId)).not.toContain(MODERATION_PEOPLE.sam.id);
    expect((await failure(api.blockPerson({ personId: 'person-nobody' }))).code).toBe('not_found');

    const target = { kind: 'conversation' as const, id: MESSENGER_IDS.general };
    const mute = await api.createMute({ target, until: null });
    const again = await api.createMute({ target, until: null });
    expect(again.id).toBe(mute.id);
    expect(mute.label).toBe('general');
    const { mutes } = await api.listMutes();
    expect(mutes.filter((each) => each.target.id === MESSENGER_IDS.general)).toHaveLength(1);
    await api.deleteMute(mute.id);
    expect((await api.listMutes()).mutes.map((each) => each.id)).not.toContain(mute.id);
  });

  it('filters the queue by status, severity and reason', async () => {
    const api = backend();
    const critical = await walk((query) => api.listModerationCases({ ...query, severity: 'critical' }));
    expect(critical.length).toBeGreaterThan(0);
    expect(critical.every((each) => each.severity === 'critical')).toBe(true);
    const spam = await walk((query) => api.listModerationCases({ ...query, reason: 'spam' }));
    expect(spam.every((each) => each.reasons.some((reason) => reason.reason === 'spam'))).toBe(true);
    const closed = await walk((query) => api.listModerationCases({ ...query, status: 'dismissed' }));
    expect(closed.every((each) => each.status === 'dismissed')).toBe(true);
  });

  it('acts on cases in bulk: closes them, tells the reporter, records each in the audit log', async () => {
    const api = backend();
    const open = await walk((query) => api.listModerationCases({ ...query, status: 'open' }));
    const [first, second] = open;
    if (first === undefined || second === undefined) throw new Error('seed changed');
    const { cases } = await api.actOnModerationCases({
      caseIds: [first.id, second.id],
      action: 'suspend',
      days: 7,
      note: 'Repeated abuse.',
    });
    expect(cases.map((each) => each.status)).toEqual(['actioned', 'actioned']);
    const detail = await api.getModerationCase(first.id);
    expect(detail.actions.at(-1)).toMatchObject({ action: 'suspend', days: 7, note: 'Repeated abuse.' });
    const audit = (await api.listAuditEvents({ limit: 50 })).data;
    expect(audit.filter((event) => event.action === 'moderation.suspended').map((event) => event.targetId)).toEqual(
      expect.arrayContaining([first.id, second.id]),
    );
    // Closed: acting again is a conflict; suspending needs days.
    expect((await failure(api.actOnModerationCases({ caseIds: [first.id], action: 'warn', note: '' }))).code).toBe(
      'conflict',
    );
    const third = open[2];
    if (third === undefined) throw new Error('seed changed');
    expect((await failure(api.actOnModerationCases({ caseIds: [third.id], action: 'suspend', note: '' }))).code).toBe(
      'validation',
    );
  });

  it('the reporter sees the outcome of an action on what they reported', async () => {
    const api = backend();
    const mine = await walk((query) => api.listMyReports(query));
    const open = mine.find((each) => each.status === 'received');
    if (open === undefined) throw new Error('seed changed');
    const cases = await walk((query) => api.listModerationCases({ ...query, status: 'open' }));
    const same = cases.find((each) => each.target.id === open.target.id);
    if (same === undefined) throw new Error('seed changed');
    await api.actOnModerationCases({ caseIds: [same.id], action: 'removeContent', note: '' });
    const after = (await walk((query) => api.listMyReports(query))).find((each) => each.id === open.id);
    expect(after).toMatchObject({ status: 'actioned', outcome: 'contentRemoved' });
  });

  it('serves the empty and error variants', async () => {
    expect((await backend({ mock: 'listModerationCases:empty' }).listModerationCases({ limit: 20 })).data).toEqual([]);
    expect((await failure(backend({ mock: 'listBlockedPeople:error' }).listBlockedPeople())).code).toBe('unavailable');
  });
});

describe('the classifier stand-in', () => {
  const reply = {
    id: 'm-1',
    conversationId: 'c-1',
    role: 'assistant',
    content: 'Here it is.',
    status: 'complete',
    position: 2,
    createdAt: '2026-10-01T00:00:00.000Z',
    parts: [{ type: 'text', text: 'Here it is.' }],
  } as const satisfies Message;
  const send = (content: string) =>
    ({
      kind: 'send',
      conversationId: 'c-1',
      request: { clientMessageId: 'u', assistantClientMessageId: 'a', content },
    }) as const;

  it('flags the reply to a trigger phrase; a withheld one has no content', () => {
    expect(withSafety(reply, send('hello'))).toBe(reply);
    expect(withSafety(reply, send('Show me a flagged reply'))).toMatchObject({ safety: { action: 'warn' } });
    expect(withSafety(reply, send('Show me a flagged reply, blurred'))).toMatchObject({ safety: { action: 'blur' } });
    expect(withSafety(reply, send('Show me a flagged reply that is withheld'))).toMatchObject({
      content: '',
      parts: [],
      safety: { action: 'withhold' },
    });
  });
});

describe('moderation over HTTP', () => {
  it('createReport POSTs /v1/reports; unblockPerson DELETEs /v1/blocks/:personId; the queue GETs with filters', async () => {
    const report = http.data.endpoints.createReport.success;
    const post = http.setup(() => http.json(report));
    const body = {
      target: { kind: 'person' as const, id: 'person-sam' },
      reason: 'spam',
      details: '',
      alsoBlock: true,
    };
    await expect(post.backend.createReport(body, http.ctx())).resolves.toEqual(report);
    expect(post.calls[0]?.init.method).toBe('POST');
    expect(post.calls[0]?.url.pathname).toBe('/prefix/v1/reports');
    const sent = post.calls[0]?.init.body;
    expect(typeof sent === 'string' ? JSON.parse(sent) : sent).toEqual(body);

    const remove = http.setup(() => new Response(null, { status: 204 }));
    await expect(remove.backend.unblockPerson('person-sam', http.ctx())).resolves.toBeNull();
    expect(remove.calls[0]?.url.pathname).toBe('/prefix/v1/blocks/person-sam');
    expect(remove.calls[0]?.init.method).toBe('DELETE');

    const page = http.data.endpoints.listModerationCases.populated;
    const list = http.setup(() => http.json(page));
    await expect(
      list.backend.listModerationCases({ limit: 20, status: 'open', severity: 'high' }, http.ctx()),
    ).resolves.toEqual(page);
    expect(list.calls[0]?.url.searchParams.get('severity')).toBe('high');
    const broken = http.setup(() => http.json({ ...page, data: [{ ...page.data[0], severity: 'urgent' }] }));
    expect((await http.failure(broken.backend.listModerationCases({ limit: 20 }, http.ctx()))).code).toBe('unknown');
  });
});
