/**
 * The attention inbox in LOCAL mode (L.6; SQLite, per app): an approval filed for the app's person becomes ONE item
 * however often the inbox is read, the badge counts what is unread, read and dismissed stick, and an approval decided
 * leaves the inbox. The old hosted build's people, organisations and mutants are ./verify-attention.test.ts's; a parked
 * session's prompt in the real app is ../work-queue/verify-local-queue.test.ts's.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApprovalCreated, AttentionBadge, AttentionInbox } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { ownerOf } from '../sessions/service.ts';
import { pgSessionStore } from '../sessions/store.ts';
import { resetFinishedMarks } from './sync.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('the attention inbox (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };
  const file = (title: string) =>
    call<ApprovalCreated>('POST', '/v1/approvals', {
      tool: 'shell.run',
      title,
      args: { command: 'pnpm db:migrate' },
      preview: { kind: 'command', data: {} },
      risk: 'high',
      source: 'agent',
      requester: { kind: 'agent', id: 'local-agent', name: 'Your agent', ownerId: LOCAL_USER_ID },
    });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-attention-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    // Every card asks the person (the default policy would let a low-risk one through).
    await call('POST', '/v1/approval-policies', {
      scope: 'org',
      subject: { kind: 'default', id: null, name: null },
      level: 'ask_all',
    });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('lists an approval once, counts it, keeps read and dismissed, and drops it once decided', async () => {
    const first = await file('Run the migration');
    const second = await file('Drop the cache');
    const inbox = await call<AttentionInbox>('GET', '/v1/attention');
    await call<AttentionInbox>('GET', '/v1/attention');
    const ids = (await call<AttentionInbox>('GET', '/v1/attention')).items.map((item) => item.partId);
    expect(ids.filter((id) => id === first.approval.id).length, 'once, however often it is read').toBe(1);
    expect(ids).toContain(second.approval.id);
    const badge = await call<AttentionBadge>('GET', '/v1/attention/badge');
    expect(badge.unread).toBe(2);

    const firstItem = inbox.items.find((item) => item.partId === first.approval.id);
    const secondItem = inbox.items.find((item) => item.partId === second.approval.id);
    if (firstItem === undefined || secondItem === undefined) throw new Error('the approvals are not in the inbox');
    expect(firstItem.kind).toBe('permission');
    expect(firstItem.urgency).toBe('high');
    expect((await call<AttentionBadge>('POST', '/v1/attention/read', { ids: [firstItem.id] })).unread).toBe(1);
    expect((await call<AttentionBadge>('GET', '/v1/attention/badge')).unread, 'read sticks').toBe(1);
    await call('POST', `/v1/attention/${secondItem.id}/dismiss`);
    const afterDismiss = await call<AttentionInbox>('GET', '/v1/attention');
    expect(
      afterDismiss.items.map((item) => item.id),
      'dismissed sticks',
    ).not.toContain(secondItem.id);

    const decided = await t.request('POST', `/v1/approvals/${first.approval.id}/decision`, {
      token: TOKEN,
      body: { actionId: 'approve', argsHash: first.approval.argsHash },
    });
    expect(decided.statusCode, decided.body).toBe(200);
    const after = await call<AttentionInbox>('GET', '/v1/attention');
    expect(
      after.items.map((item) => item.partId),
      'a decided approval leaves',
    ).not.toContain(first.approval.id);
  });

  it('files ONE finished item per session however many turns finished, re-opens it for a later turn, and the badge only counts', async () => {
    resetFinishedMarks();
    const project = await call<{ id: string }>('POST', '/v1/code/projects', {
      name: 'attention-turns',
      source: { kind: 'empty' },
    });
    const session = await call<{ id: string }>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      title: 'long session',
    });
    const services = t.built.services;
    const store = pgSessionStore({
      services,
      owner: ownerOf(await localPrincipal(services.db, services.now())),
      newId: randomUUID,
    });
    const saveTurn = (index: number) =>
      store.saveTurn({
        id: randomUUID(),
        sessionId: session.id,
        status: 'done',
        input: `step ${String(index)}`,
        steps: [],
        startedAt: services.now().getTime() - 60_000 + index,
        endedAt: services.now().getTime(),
        error: null,
      });
    for (let index = 0; index < 30; index++) await saveTurn(index);
    const finished = async () =>
      (await call<AttentionInbox>('GET', '/v1/attention')).items.filter(
        (item) => item.source.kind === 'session' && item.source.sessionId === session.id,
      );
    const once = await finished();
    expect(once.length, 'one item for thirty finished turns').toBe(1);
    expect(once[0]?.kind).toBe('review');
    // Read: the badge drops it; a later turn of the same session makes it unread again (still one item).
    const before = (await call<AttentionBadge>('GET', '/v1/attention/badge')).unread;
    await call('POST', '/v1/attention/read', { ids: [once[0]?.id ?? ''] });
    expect((await call<AttentionBadge>('GET', '/v1/attention/badge')).unread).toBe(before - 1);
    t.advance(1_000);
    await saveTurn(31);
    const again = await finished();
    expect(again.length, 'still one item').toBe(1);
    expect(again[0]?.id).toBe(once[0]?.id);
    expect((await call<AttentionBadge>('GET', '/v1/attention/badge')).unread, 'unread again').toBe(before);
  });
  it('never lets a finish hide a failure: same sync, or later while the failure is unread', async () => {
    resetFinishedMarks();
    const project = await call<{ id: string }>('POST', '/v1/code/projects', {
      name: 'attention-failure',
      source: { kind: 'empty' },
    });
    const session = await call<{ id: string }>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      title: 'flaky session',
    });
    const services = t.built.services;
    const store = pgSessionStore({
      services,
      owner: ownerOf(await localPrincipal(services.db, services.now())),
      newId: randomUUID,
    });
    const saveTurn = async (status: 'done' | 'failed') => {
      t.advance(1_000);
      await store.saveTurn({
        id: randomUUID(),
        sessionId: session.id,
        status,
        input: status,
        steps: [],
        startedAt: services.now().getTime() - 500,
        endedAt: services.now().getTime(),
        error: status === 'failed' ? 'the turn failed' : null,
      });
    };
    const item = async () => {
      const items = (await call<AttentionInbox>('GET', '/v1/attention')).items.filter(
        (entry) => entry.source.kind === 'session' && entry.source.sessionId === session.id,
      );
      expect(items.length, 'one item for the session').toBe(1);
      return items[0];
    };
    // A failure and then a finish, both before the inbox is read: the failure is what is filed.
    await saveTurn('failed');
    await saveTurn('done');
    const first = await item();
    expect(first?.kind, 'the failure, not the later finish').toBe('supervisor');
    expect(first?.urgency).toBe('high');
    // Another finish while the failure is unread: still the failure.
    await saveTurn('done');
    expect((await item())?.kind).toBe('supervisor');
    // Once it is read, a later finish re-opens the item as a review, unread again.
    await call('POST', '/v1/attention/read', { ids: [first?.id ?? ''] });
    const read = (await call<AttentionBadge>('GET', '/v1/attention/badge')).unread;
    await saveTurn('done');
    const later = await item();
    expect(later?.kind).toBe('review');
    expect(later?.status).toBe('open');
    expect((await call<AttentionBadge>('GET', '/v1/attention/badge')).unread, 'unread again').toBe(read + 1);
  });
});
