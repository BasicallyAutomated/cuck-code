/**
 * The realtime WebSocket in LOCAL mode (SQLite, one person, no LISTEN/NOTIFY; server/features/realtime/hub.ts): the
 * local guard decides who connects (a loopback Host and the launch token, in `hello` or on the upgrade the LAN
 * page's gateway makes), stored events arrive live, after their transaction commits and never when it rolls back,
 * replay and resync from a cursor, ephemeral events, viewers, module actions, pruning. The second-person parts of
 * ./realtime.test.ts (audiences across people and organisations, presence of others, typing, sign-out) are server
 * mode's: local mode has one person.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RealtimeServerFrame } from '../../../src/api/contract/index.ts';
import type { RealtimeAudience } from '../../core/events.ts';
import { defineModule, type ServerModule } from '../../core/module.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { CLOSE, STALE_MS } from './hub.ts';
import { realtimeDb } from './repo.ts';
import { prune } from './service.ts';
import { Client, deferred } from './testing/client.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('realtime (local mode, sqlite)', () => {
  let t: TestServer;
  let url: string;
  const open: Client[] = [];

  const testModule: ServerModule = defineModule({
    id: 'realtime-local-test',
    hooks: {
      realtimeAction(action, context) {
        if (action.type !== 'code.lsp.close') return Promise.resolve(false);
        context.reply({ type: 'resource.changed', resource: `echo:${context.principal.userId}` });
        return Promise.resolve(true);
      },
    },
  });

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN }, [...LOCAL_MODULES, testModule]);
    const address = await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    url = `${address.replace(/^http/, 'ws')}/v1/realtime`;
  });
  afterAll(async () => {
    for (const client of open) client.close();
    await t.close();
  });

  const connect = async (cursor: string | null = null, token: string | null = TOKEN) => {
    const client = await Client.open(url);
    open.push(client);
    client.send({ kind: 'hello', token, cursor });
    const ready = await client.take((f) => f.kind === 'ready', 'ready');
    return { client, cursor: (ready as { cursor: string }).cursor };
  };
  const me: RealtimeAudience = { users: [LOCAL_USER_ID] };
  const publish = (resource: string, audience: RealtimeAudience = me) =>
    t.built.services.hooks.publishRealtime(t.handle.db, audience, { type: 'resource.changed', resource });
  const changed = (frame: RealtimeServerFrame) => frame.kind === 'event' && frame.event.type === 'resource.changed';

  it('answers a plain GET with 426 (the upgrade is the WebSocket)', async () => {
    const res = await t.request('GET', '/v1/realtime', { token: TOKEN });
    expect(res.statusCode).toBe(426);
  });

  it('closes with 4401 without the launch token, or with a wrong one', async () => {
    for (const token of [null, 'not-the-launch-token-at-all', randomBytes(24).toString('hex')]) {
      const client = await Client.open(url);
      client.send({ kind: 'hello', token, cursor: null });
      expect((await client.closed).code).toBe(CLOSE.unauthorized);
    }
  });

  it('refuses a foreign Host (DNS rebinding) even with the token', async () => {
    const client = await Client.open(url, { host: `evil.example:${new URL(url).port}` });
    client.send({ kind: 'hello', token: TOKEN, cursor: null });
    expect((await client.closed).code).toBe(CLOSE.unauthorized);
  });

  it('lets in the upgrade that carries the token itself (the LAN page gateway), with no token in hello', async () => {
    const client = await Client.open(url, { authorization: `Bearer ${TOKEN}` });
    open.push(client);
    client.send({ kind: 'hello', token: null, cursor: null });
    await client.take((f) => f.kind === 'ready', 'ready');
    await publish('via-the-gateway');
    expect((await client.event('resource.changed')).resource).toBe('via-the-gateway');
    client.close();
  });

  it('says ready with the launch token, answers ping, and is the one person', async () => {
    const { client, cursor } = await connect();
    expect(cursor).toMatch(/^\d+$/);
    client.send({ kind: 'ping' });
    await client.take((f) => f.kind === 'pong', 'pong');
    const row = await realtimeDb(t.handle.db)
      .selectFrom('realtime_connections')
      .select(['user_id', 'org_id'])
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ user_id: LOCAL_USER_ID, org_id: LOCAL_ORG_ID });
    client.close();
  });

  it('delivers stored events live, to the person and their organisation, with rising cursors', async () => {
    const a = await connect();
    await publish('to-me');
    await publish('to-the-org', { org: LOCAL_ORG_ID });
    await publish('not-me', { users: [randomUUID()] });
    const first = await a.client.take(changed, 'event');
    const second = await a.client.take(changed, 'event');
    expect(first).toMatchObject({ event: { resource: 'to-me' } });
    expect(second).toMatchObject({ event: { resource: 'to-the-org' } });
    const [one, two] = [first, second].map((f) => BigInt((f as { cursor: string }).cursor));
    expect(one !== undefined && two !== undefined && one > BigInt(a.cursor) && two > one).toBe(true);
    await a.client.none('resource.changed');
    a.client.close();
  });

  it("sends a transaction's event only after it commits, and never one that rolled back", async () => {
    const live = await connect();
    const held = deferred();
    const written = deferred();
    const slow = t.handle.db.transaction().execute(async (trx) => {
      await t.built.services.hooks.publishRealtime(trx, me, { type: 'resource.changed', resource: 'committed' });
      written.resolve();
      await held.promise;
    });
    await written.promise;
    // The transaction holds the one connection: nothing is sent while it is open.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(live.client.frames.filter(changed)).toEqual([]);
    held.resolve();
    await slow;
    expect((await live.client.event('resource.changed')).resource).toBe('committed');

    await t.handle.db
      .transaction()
      .execute(async (trx) => {
        await t.built.services.hooks.publishRealtime(trx, me, { type: 'resource.changed', resource: 'rolled-back' });
        throw new Error('roll it back');
      })
      .catch(() => undefined);
    await publish('after-the-rollback');
    expect((await live.client.event('resource.changed')).resource).toBe('after-the-rollback');
    await live.client.none('resource.changed');
    live.client.close();
  });

  it('replays what a reconnecting client missed from its cursor, and resyncs a cursor it cannot', async () => {
    const first = await connect();
    first.client.close();
    await first.client.closed;
    await publish('missed-1');
    await publish('not-mine', { users: [randomUUID()] });
    await publish('missed-2');
    const again = await connect(first.cursor);
    expect(again.cursor).toBe(first.cursor);
    expect((await again.client.event('resource.changed')).resource).toBe('missed-1');
    expect((await again.client.event('resource.changed')).resource).toBe('missed-2');
    await again.client.none('resource.changed');
    again.client.close();

    for (const cursor of ['not-a-cursor', '999999999999']) {
      const client = await Client.open(url);
      open.push(client);
      client.send({ kind: 'hello', token: TOKEN, cursor });
      const resync = await client.take((f) => f.kind === 'resync', 'resync');
      const ready = await client.take((f) => f.kind === 'ready', 'ready');
      expect(ready).toEqual({ kind: 'ready', cursor: (resync as { cursor: string }).cursor });
      client.close();
    }
  });

  it('sends ephemeral events without storing them', async () => {
    const a = await connect();
    const count = async () =>
      (
        await realtimeDb(t.handle.db)
          .selectFrom('realtime_events')
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .executeTakeFirstOrThrow()
      ).n;
    const before = await count();
    await t.built.services.hooks.publishRealtime(
      t.handle.db,
      me,
      { type: 'resource.changed', resource: 'ephemeral' },
      { ephemeral: true },
    );
    expect((await a.client.event('resource.changed')).resource).toBe('ephemeral');
    expect(await count()).toBe(before);
    a.client.close();
  });

  it('keeps viewers per resource, and hands other actions to the modules', async () => {
    const a = await connect();
    a.client.send({ kind: 'action', action: { type: 'viewing', resource: 'doc:1', viewing: true } });
    expect((await a.client.event('viewers')).viewers.map((v) => v.id)).toEqual([LOCAL_USER_ID]);
    a.client.send({ kind: 'action', action: { type: 'code.lsp.close', projectId: randomUUID(), path: 'a.ts' } });
    expect((await a.client.event('resource.changed')).resource).toBe(`echo:${LOCAL_USER_ID}`);
    a.client.close();
  });

  it('prunes events past the replay window (old cursors then resync) and stale connections', async () => {
    const old = await connect();
    old.client.close();
    await old.client.closed;
    await publish('will-be-pruned');
    t.advance((t.config.REALTIME_REPLAY_SECONDS + 60) * 1000 + STALE_MS);
    const result = await prune(t.built.services, STALE_MS);
    expect(result.events).toBeGreaterThan(0);
    const client = await Client.open(url);
    open.push(client);
    client.send({ kind: 'hello', token: TOKEN, cursor: old.cursor });
    await client.take((f) => f.kind === 'resync', 'resync');
    await client.take((f) => f.kind === 'ready', 'ready');
    // The next event's seq is above every pruned one (AUTOINCREMENT never hands one out again).
    await publish('after-the-prune');
    const next = await client.take(changed, 'the next event');
    expect(BigInt((next as { cursor: string }).cursor) > BigInt(old.cursor)).toBe(true);
    client.close();
  });
});
