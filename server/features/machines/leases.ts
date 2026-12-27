/**
 * Leases and the tool audit (A3.3; DESIGN.md § Architecture › Leases). A lease is someone using a machine at a
 * level; on a worker it is one worker session, and ENDING the lease ends the session, which disposes the worker's
 * host and stops every process it started (the kill switch). Every call made on a lease is written to
 * `machine_tool_audit` BEFORE it is sent — its tool and target only (a path, a program's name), never its contents or
 * arguments — and marked ok or failed when it returns. A call that cannot be audited is not sent.
 */
import { randomUUID } from 'node:crypto';
import type { HostHello } from '../../../packages/tool-host/src/protocol/messages.ts';
import type { CallEvent, ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';
import { toolError } from '../../../packages/tool-host/src/protocol/errors.ts';
import type { WorkerJobLimits } from '../../../packages/tool-host/src/protocol/worker.ts';
import type { WorkerSession } from '../../../packages/tool-host/src/wire/worker-hub.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import { logEvent, toLease, type LeaseRecord, type MachinesDb } from './repo.ts';
import type { MachineLevel } from './rules.ts';

export type LeaseEnd = 'done' | 'killed' | 'revoked' | 'disconnected' | 'error';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How long a lease stays alive without a heartbeat (A3.27): three missed 10-second beats. */
export const LEASE_HEARTBEAT_TTL_MS = 30_000;

/** The holder is alive: its lease's heartbeat moves to `now` (an ended lease is left as it is). */
export async function heartbeatLease(db: MachinesDb, leaseId: string, now: Date): Promise<boolean> {
  const row = await db
    .updateTable('machine_leases')
    .set({ heartbeat_at: now })
    .where('id', '=', leaseId)
    .where('ended_at', 'is', null)
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}

/** Of `leaseIds`, the leases that are open and beat within `ttlMs` of `now`. */
export async function liveLeases(
  db: MachinesDb,
  leaseIds: readonly string[],
  now: Date,
  ttlMs: number = LEASE_HEARTBEAT_TTL_MS,
): Promise<ReadonlySet<string>> {
  // A lease id is a uuid; any other owner (a hub session the fleet hears from directly) is not a machine lease.
  const ids = leaseIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return new Set();
  const rows = await db
    .selectFrom('machine_leases')
    .select('id')
    .where('id', 'in', ids)
    .where('ended_at', 'is', null)
    .where('heartbeat_at', '>=', new Date(now.getTime() - ttlMs))
    .execute();
  return new Set(rows.map((row) => row.id));
}

/** The fleet's `LeaseLiveness` (server/features/fleet/orphans.ts) over the machine leases. */
export function leaseLiveness(
  db: MachinesDb,
  now: () => Date,
  ttlMs: number = LEASE_HEARTBEAT_TTL_MS,
): { alive(leaseIds: readonly string[]): Promise<ReadonlySet<string>> } {
  return {
    alive: (leaseIds) => liveLeases(db, leaseIds, now(), ttlMs),
  };
}

/** What a lease's holder calls: a tool host whose every call is audited. */
export interface LeasedHost {
  readonly lease: LeaseRecord;
  /** What the worker's host announced for this session (its platform, tools, mode). */
  readonly hello: Omit<HostHello, 'type'>;
  call(
    call: { readonly id: string; readonly tool: string; readonly input: unknown; readonly timeoutMs?: number },
    context?: { readonly signal?: AbortSignal; readonly onEvent?: (event: CallEvent) => void },
  ): Promise<ToolResult>;
}

const PATH_KEYS = ['path', 'from', 'to', 'cwd'] as const;

/**
 * The limits a lease's worker session carries (A3.9; DESIGN.md § Resource reservations › Enforcement): its request
 * at Sandbox (the worker's runner holds the container to it) and Direct (each command in a scope or Job Object),
 * none at Full, which cannot be contained and is watched, never capped (it still counts against the reservation).
 */
export function leaseLimits(level: MachineLevel, request: WorkerJobLimits | undefined): WorkerJobLimits | undefined {
  return level === 'full' ? undefined : request;
}

/** The audit's target for a call: the first path it names, or a command's program name; never its contents. */
export function auditTarget(tool: string, input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  if (tool === 'cmd.run' || tool === 'proc.spawn') {
    const command = record['command'];
    if (typeof command !== 'string') return null;
    const program = command.trim().split(/\s+/)[0] ?? '';
    return program.slice(0, 120) || null;
  }
  for (const key of PATH_KEYS) {
    const value = record[key];
    if (typeof value === 'string') return value.slice(0, 300);
  }
  return null;
}

export async function insertLease(
  db: MachinesDb,
  lease: {
    /** The lease's id when it was chosen before (an AutoHUB lease asks the hub under it first, L.20). */
    readonly id?: string;
    readonly machineId: string;
    readonly userId: string;
    readonly level: MachineLevel;
    readonly purpose: string;
    readonly root: string;
    readonly sessionId: string | null;
    readonly request?: WorkerJobLimits;
  },
  now: Date,
): Promise<LeaseRecord> {
  const row = await db
    .insertInto('machine_leases')
    .values({
      id: lease.id ?? randomUUID(),
      machine_id: lease.machineId,
      user_id: lease.userId,
      level: lease.level,
      session_id: lease.sessionId,
      purpose: lease.purpose,
      root: lease.root,
      started_at: now,
      ended_at: null,
      end_reason: null,
      ended_by: null,
      // Written here on both dialects: SQLite's column has no default (./migrations/0002).
      heartbeat_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await logEvent(db, lease.machineId, lease.userId, 'machine.lease.started', {
    leaseId: row.id,
    level: lease.level,
    purpose: lease.purpose,
    limits: leaseLimits(lease.level, lease.request) ?? null,
  });
  return toLease(row);
}

/** Marks a lease ended (once: an ended lease is left as it is); answers whether this call ended it. */
export async function closeLease(
  db: MachinesDb,
  lease: LeaseRecord,
  reason: LeaseEnd,
  actorId: string | null,
  now: Date,
): Promise<boolean> {
  const row = await db
    .updateTable('machine_leases')
    .set({ ended_at: now, end_reason: reason, ended_by: actorId })
    .where('id', '=', lease.id)
    .where('ended_at', 'is', null)
    .returning('id')
    .executeTakeFirst();
  if (row === undefined) return false;
  await logEvent(db, lease.machineId, actorId, 'machine.lease.ended', { leaseId: lease.id, reason });
  return true;
}

/** Wraps a worker session so every call is audited before it is sent. */
export function auditedHost(db: MachinesDb, lease: LeaseRecord, session: WorkerSession): LeasedHost {
  return {
    lease,
    hello: session.hello,
    async call(call, context) {
      let auditId: string;
      try {
        const row = await db
          .insertInto('machine_tool_audit')
          .values({ lease_id: lease.id, tool: call.tool, target: auditTarget(call.tool, call.input), ok: null })
          .returning('id')
          .executeTakeFirstOrThrow();
        auditId = row.id;
      } catch {
        return { ok: false, error: toolError('internal', 'the call could not be audited; it was not sent') };
      }
      const result = await session.call(call, context);
      await db.updateTable('machine_tool_audit').set({ ok: result.ok }).where('id', '=', auditId).execute();
      // A call that came back is a sign of life (A3.27); a beat that fails to write only shortens the lease's life.
      await heartbeatLease(db, lease.id, new Date()).catch(() => false);
      return result;
    },
  };
}

/** Writes one call's audit row (before it is sent); null when it could not be written (the call is then not sent). */
async function auditBefore(db: MachinesDb, lease: LeaseRecord, tool: string, input: unknown): Promise<string | null> {
  try {
    const row = await db
      .insertInto('machine_tool_audit')
      .values({ lease_id: lease.id, tool, target: auditTarget(tool, input), ok: null })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  } catch {
    return null;
  }
}

/**
 * An in-process tool host (an SSH machine's, ./ssh/host.ts) whose every call is audited on `lease` before it runs,
 * exactly like a worker session's (`auditedHost`). Its gate, terminals and dispose are the host's own.
 */
export function auditedToolHost(db: MachinesDb, lease: LeaseRecord, host: ToolHost): ToolHost {
  return {
    hello: () => host.hello(),
    subscribe: (listener) => host.subscribe(listener),
    permissions: host.permissions,
    audit: host.audit,
    dispose: () => host.dispose(),
    async call(call, context) {
      const auditId = await auditBefore(db, lease, call.tool, call.input);
      if (auditId === null)
        return { ok: false, error: toolError('internal', 'the call could not be audited; it was not sent') };
      const result = await host.call(call, context);
      await db.updateTable('machine_tool_audit').set({ ok: result.ok }).where('id', '=', auditId).execute();
      await heartbeatLease(db, lease.id, new Date()).catch(() => false);
      return result;
    },
  };
}

export async function toolAudit(
  db: MachinesDb,
  leaseId: string,
): Promise<readonly { readonly tool: string; readonly target: string | null; readonly ok: boolean | null }[]> {
  return db
    .selectFrom('machine_tool_audit')
    .select(['tool', 'target', 'ok'])
    .where('lease_id', '=', leaseId)
    .orderBy('id')
    .execute();
}
