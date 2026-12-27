/**
 * The LAN swarm's tables (./migrations/0001_swarm.sql), in the system scope: this app's own records of who it is,
 * who may use this machine and whom it uses. Both dialects (local mode runs them on SQLite).
 */
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { brand } from '../../../brand/brand.config.ts';
import type { Kysely } from 'kysely';
import type { EffectiveLevel } from '../machines/rules.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type SwarmTables = {
  swarm_self: { id: 'self'; instance_id: string; name: string; created_at: Date };
  swarm_pairing_codes: {
    code_hash: string;
    created_at: Date;
    expires_at: Date;
    used_at: Date | null;
    peer_id: string | null;
  };
  swarm_peers: {
    id: string;
    instance_id: string;
    name: string;
    public_key: string | null;
    ceiling: string;
    paired_at: Date;
    last_seen_at: Date | null;
    removed_at: Date | null;
  };
  swarm_links: {
    instance_id: string;
    name: string;
    url: string;
    pin: string;
    peer_id: string;
    public_key: string;
    private_key_sealed: string;
    machine_id: string;
    paired_at: Date;
  };
};

export type SwarmDb = Kysely<SwarmTables>;

export const CEILINGS: readonly EffectiveLevel[] = ['none', 'sandbox', 'direct', 'full'];
export const asCeiling = (value: string): EffectiveLevel => CEILINGS.find((level) => level === value) ?? 'none';

export interface SelfRecord {
  readonly instanceId: string;
  readonly name: string;
}

/** Who this instance is, made at the first start (`name` overrides the stored name when given). */
export async function loadSelf(db: SwarmDb, now: Date, name: string | undefined): Promise<SelfRecord> {
  const row = await db.selectFrom('swarm_self').selectAll().where('id', '=', 'self').executeTakeFirst();
  if (row !== undefined) {
    if (name !== undefined && name !== row.name) {
      await db.updateTable('swarm_self').set({ name }).where('id', '=', 'self').execute();
      return { instanceId: row.instance_id, name };
    }
    return { instanceId: row.instance_id, name: row.name };
  }
  const made = {
    instanceId: `i_${randomUUID().replace(/-/g, '')}`,
    name: (name ?? hostname()).slice(0, 80) || brand.app.name,
  };
  await db
    .insertInto('swarm_self')
    .values({ id: 'self', instance_id: made.instanceId, name: made.name, created_at: now })
    .execute();
  return made;
}

export interface PeerRecord {
  readonly id: string;
  readonly instanceId: string;
  readonly name: string;
  readonly publicKey: string | null;
  readonly ceiling: EffectiveLevel;
  readonly pairedAt: Date;
  readonly lastSeenAt: Date | null;
  readonly removedAt: Date | null;
}

const toPeer = (row: SwarmTables['swarm_peers']): PeerRecord => ({
  id: row.id,
  instanceId: row.instance_id,
  name: row.name,
  publicKey: row.public_key,
  ceiling: asCeiling(row.ceiling),
  pairedAt: new Date(row.paired_at),
  lastSeenAt: row.last_seen_at === null ? null : new Date(row.last_seen_at),
  removedAt: row.removed_at === null ? null : new Date(row.removed_at),
});

export async function getPeer(db: SwarmDb, peerId: string): Promise<PeerRecord | null> {
  const row = await db.selectFrom('swarm_peers').selectAll().where('id', '=', peerId).executeTakeFirst();
  return row === undefined ? null : toPeer(row);
}

/** The peers that may use this machine now (removed ones left out). */
export async function livePeers(db: SwarmDb): Promise<readonly PeerRecord[]> {
  const rows = await db
    .selectFrom('swarm_peers')
    .selectAll()
    .where('removed_at', 'is', null)
    .orderBy('paired_at')
    .execute();
  return rows.map(toPeer);
}

export type LinkRecord = SwarmTables['swarm_links'];

export async function listLinks(db: SwarmDb): Promise<readonly LinkRecord[]> {
  return db.selectFrom('swarm_links').selectAll().orderBy('paired_at').execute();
}
