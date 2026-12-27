/**
 * Changing a box over the LAN swarm (L.23): a paired instance asks THIS box to change one of its machines' ceilings or
 * its Accept workers switch (`cuck serve ceiling --peer <box>`, `cuck serve accept-workers --peer <box>`, or the app's
 * `changeSwarmRemote`). This box decides, by its own rule, never the asking instance's:
 *
 *  - "Allow changes from paired instances" (Settings › Working together, `cuck serve remote-changes on|off`) must be
 *    on HERE; it is off by default (no `swarm_settings` row is off);
 *  - its ceiling for the asking instance must not be None (./peers.ts refuses the control socket before this);
 *  - the change runs through this box's own routes (`PATCH /v1/machines/:id`, `PATCH /v1/worker-gateway`) as this
 *    machine with its launch token, so their own checks apply (an unknown machine, a level its rules refuse);
 *  - every change asked is recorded (`swarm_remote_changes`), applied or refused with the reason, and shown on this
 *    box (`GET /v1/swarm` `remoteChanges`).
 *
 * This box's ceiling for the asking instance itself is NOT among what may be changed: an instance never raises what
 * it may do here.
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type {
  MachineEntry,
  MachinesData,
  SwarmRemoteChange,
  SwarmRemoteChangeRequest,
} from '../../../src/api/contract/index.ts';
import { swarmRemoteChangeRequestSchema } from '../../../src/api/worker/http/swarm.ts';
import type { Kysely } from 'kysely';
import type { PeerRecord } from './repo.ts';
import { SwarmRefusal } from './peers.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type RemoteChangeTables = {
  swarm_settings: { id: 'settings'; allow_remote_changes: boolean | number; changed_at: Date };
  swarm_remote_changes: {
    id: string;
    peer_id: string;
    peer_name: string;
    instance_id: string;
    kind: 'ceiling' | 'accept-workers';
    machine_id: string | null;
    machine_name: string | null;
    value: string;
    outcome: 'applied' | 'refused';
    reason: string | null;
    created_at: Date;
  };
};

export type RemoteChangeDb = Kysely<RemoteChangeTables>;

/** How many changes the settings section shows. */
export const RECENT_CHANGES = 20;

/** A change as it crosses the swarm (`swarm.hello` `change`), checked like the HTTP body; null when it is none. */
export function parseChange(value: unknown): SwarmRemoteChangeRequest | null {
  const parsed = swarmRemoteChangeRequestSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What applying a change needs of this box: its own routes, in process, as this machine. */
export interface BoxRoutes {
  machines(): Promise<readonly MachineEntry[]>;
  setCeiling(
    machineId: string,
    ceiling: string,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
  setAcceptWorkers(on: boolean): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
}

/** The box's own routes over in-process requests with its launch token (the routes' own checks apply). */
export function boxRoutes(fastify: FastifyInstance, token: string | undefined): BoxRoutes {
  const call = async (method: 'GET' | 'PATCH', url: string, payload?: object) => {
    const answer = await fastify.inject({
      method,
      url,
      headers: {
        host: '127.0.0.1',
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    });
    return { status: answer.statusCode, body: answer.body };
  };
  const outcome = (answer: { status: number; body: string }) => {
    if (answer.status === 200) return { ok: true } as const;
    let reason = `refused (${String(answer.status)})`;
    try {
      const parsed = JSON.parse(answer.body) as { message?: unknown; error?: { message?: unknown } };
      if (typeof parsed.message === 'string') reason = parsed.message;
      else if (typeof parsed.error?.message === 'string') reason = parsed.error.message;
    } catch {
      // Not JSON: the status says it.
    }
    return { ok: false, reason: reason.slice(0, 500) } as const;
  };
  return {
    async machines() {
      const answer = await call('GET', '/v1/machines');
      if (answer.status !== 200) throw new Error('this box’s engine did not answer its own machines route');
      return (JSON.parse(answer.body) as MachinesData).machines;
    },
    setCeiling: async (machineId, ceiling) =>
      outcome(await call('PATCH', `/v1/machines/${encodeURIComponent(machineId)}`, { ceiling })),
    setAcceptWorkers: async (on) => outcome(await call('PATCH', '/v1/worker-gateway', { acceptWorkers: on })),
  };
}

export interface RemoteChangesOptions {
  readonly db: RemoteChangeDb;
  readonly now: () => Date;
  readonly routes: () => BoxRoutes;
  readonly log: { info(object: object, message: string): void };
}

const asBoolean = (value: boolean | number): boolean => value === true || value === 1;

export class RemoteChanges {
  readonly #options: RemoteChangesOptions;

  constructor(options: RemoteChangesOptions) {
    this.#options = options;
  }

  /** Whether this box lets its paired instances change it (no row: off). */
  async allowed(): Promise<boolean> {
    const row = await this.#options.db
      .selectFrom('swarm_settings')
      .select('allow_remote_changes')
      .where('id', '=', 'settings')
      .executeTakeFirst();
    return row !== undefined && asBoolean(row.allow_remote_changes);
  }

  async setAllowed(on: boolean): Promise<void> {
    const now = this.#options.now();
    await this.#options.db
      .insertInto('swarm_settings')
      .values({ id: 'settings', allow_remote_changes: on, changed_at: now })
      .onConflict((oc) => oc.column('id').doUpdateSet({ allow_remote_changes: on, changed_at: now }))
      .execute();
  }

  /** The latest changes asked of this box, newest first. */
  async recent(limit = RECENT_CHANGES): Promise<readonly SwarmRemoteChange[]> {
    const rows = await this.#options.db
      .selectFrom('swarm_remote_changes')
      .selectAll()
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      id: row.id,
      from: row.peer_name,
      instanceId: row.instance_id,
      kind: row.kind,
      machine: row.machine_name,
      value: row.value,
      outcome: row.outcome,
      reason: row.reason,
      at: new Date(row.created_at).toISOString(),
    }));
  }

  /**
   * One change asked by `peer`: applied when this box allows it and its own route takes it; recorded either way.
   * A refusal throws `SwarmRefusal` with the reason (the asking instance is told it).
   */
  async apply(peer: PeerRecord, change: SwarmRemoteChangeRequest): Promise<void> {
    await (
      await this.decide(peer, change)
    )();
  }

  /**
   * Decides a change asked by `peer` and answers the effect that makes it (run it to apply and record it). Refused
   * now (recorded, `SwarmRefusal` thrown) when this box does not allow changes or the machine is unknown. Split so a
   * change that closes the asking connection itself (Accept workers off) can be answered before it is made.
   */
  async decide(peer: PeerRecord, change: SwarmRemoteChangeRequest): Promise<() => Promise<void>> {
    const routes = this.#options.routes();
    let machine: { readonly id: string; readonly name: string } | null = null;
    let reason: string | null = null;
    if (change.kind === 'ceiling') {
      const found = (await routes.machines()).find((entry) => entry.id === change.machineId);
      machine = { id: change.machineId, name: found?.name ?? change.machineId };
      if (found === undefined) reason = 'This box has no such machine.';
    }
    if (reason === null && !(await this.allowed()))
      reason = 'This box does not allow changes from paired instances; turn it on there (Settings › Working together).';
    const value = change.kind === 'ceiling' ? change.ceiling : change.acceptWorkers ? 'on' : 'off';
    const record = async (refusal: string | null): Promise<void> => {
      await this.#options.db
        .insertInto('swarm_remote_changes')
        .values({
          id: `c_${randomUUID().replace(/-/g, '')}`,
          peer_id: peer.id,
          peer_name: peer.name,
          instance_id: peer.instanceId,
          kind: change.kind,
          machine_id: machine?.id ?? null,
          machine_name: machine?.name ?? null,
          value,
          outcome: refusal === null ? 'applied' : 'refused',
          reason: refusal,
          created_at: this.#options.now(),
        })
        .execute();
      this.#options.log.info(
        { peer: peer.name, kind: change.kind, machine: machine?.name ?? null, value, applied: refusal === null },
        'swarm: a paired instance asked to change this box',
      );
    };
    if (reason !== null) {
      await record(reason);
      throw new SwarmRefusal('refused', reason);
    }
    return async () => {
      const done =
        change.kind === 'ceiling'
          ? await routes.setCeiling(change.machineId, change.ceiling)
          : await routes.setAcceptWorkers(change.acceptWorkers);
      await record(done.ok ? null : done.reason);
      if (!done.ok) throw new SwarmRefusal('refused', done.reason);
    };
  }
}
