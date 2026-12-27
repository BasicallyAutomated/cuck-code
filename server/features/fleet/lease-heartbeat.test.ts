/**
 * A3.27, a lease's heartbeat (machines migration 0002, server/features/machines/leases.ts), as the fleet reads it:
 * an open lease that beat within the TTL is alive; one whose beats stopped, or that ended, is not; the fleet's own
 * heartbeats and the leases together decide (`anyAlive`). Both dialects (L.8).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { closeLease, heartbeatLease, insertLease, leaseLiveness, liveLeases } from '../machines/leases.ts';
import type { MachinesTables } from '../machines/repo.ts';
import { anyAlive, HeartbeatBook } from './orphans.ts';

describe(`lease heartbeats`, () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  it('alive while it beats, not once the beats stop or the lease ends', async () => {
    const owner = t.local;
    const db = t.built.services.db.$extendTables<MachinesTables>();
    await db
      .insertInto('machines')
      .values({
        id: 'm-heartbeat',
        owner_id: owner.userId,
        name: 'worker',
        os: 'linux',
        arch: 'x86_64',
        tool_host_version: '0.0.0',
        protocol: '1.3',
        fingerprint: 'e'.repeat(64),
        public_key: null,
        tools: '[]',
        sandboxes: false,
        gpu: false,
        enforcement: null,
        is_hub_host: false,
        worker_enabled: true,
        paired_at: new Date(),
        connected_at: null,
        last_seen_at: new Date(),
        revoked_at: null,
      })
      .execute();
    const start = new Date('2026-11-16T10:00:00Z');
    const lease = await insertLease(
      db,
      {
        machineId: 'm-heartbeat',
        userId: owner.userId,
        level: 'direct',
        purpose: 'test',
        root: '/tmp',
        sessionId: null,
      },
      start,
    );
    const ttl = 30_000;
    expect(await heartbeatLease(db, lease.id, start)).toBe(true);
    expect(await liveLeases(db, [lease.id], new Date(start.getTime() + 10_000), ttl)).toEqual(new Set([lease.id]));
    // The owner died: no beat for longer than the TTL.
    expect(await liveLeases(db, [lease.id], new Date(start.getTime() + 31_000), ttl)).toEqual(new Set());
    // A beat brings it back; ending the lease ends it for good (and a beat on an ended lease does nothing).
    expect(await heartbeatLease(db, lease.id, new Date(start.getTime() + 40_000))).toBe(true);
    expect(await liveLeases(db, [lease.id], new Date(start.getTime() + 45_000), ttl)).toEqual(new Set([lease.id]));
    await closeLease(db, lease, 'done', null, new Date(start.getTime() + 46_000));
    expect(await heartbeatLease(db, lease.id, new Date(start.getTime() + 47_000))).toBe(false);
    expect(await liveLeases(db, [lease.id], new Date(start.getTime() + 47_000), ttl)).toEqual(new Set());

    // The fleet asks both: its own book (a hub session) and the leases.
    const book = new HeartbeatBook(1_000, () => start.getTime());
    book.beat('hub-session');
    const either = anyAlive(
      book,
      leaseLiveness(db, () => new Date(start.getTime() + 47_000), ttl),
    );
    expect(await either.alive(['hub-session', lease.id, 'nobody'])).toEqual(new Set(['hub-session']));
  });
});
