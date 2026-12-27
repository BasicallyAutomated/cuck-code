/**
 * The SSH targets module's tables (./migrations/0001_ssh_targets.sql), in the system scope: server-wide rows behind
 * the module's own checks. Every change of who may do what also appends an `ssh_target_events` row.
 */
import type { Generated, Kysely } from 'kysely';
import type { MachinesTables } from '../machines/repo.ts';
import type { RuleSubject } from '../machines/rules.ts';
import type { SshLevel, SshRule } from './levels.ts';

export type SshTables = MachinesTables & {
  ssh_targets: {
    id: string;
    project_id: string;
    owner_id: string;
    name: string;
    host: string;
    port: number;
    username: string;
    credential_secret: string;
    host_key_type: string;
    host_key_blob: string;
    host_key_fingerprint: string;
    via_machine_id: string;
    via_root: string;
    read_commands: string;
    created_at: Date;
    disabled_at: Date | null;
  };
  ssh_target_rules: {
    id: string;
    target_id: string;
    subject_kind: string;
    subject_id: string | null;
    effect: string;
    level: string;
    created_by: string | null;
    created_at: Date;
  };
  ssh_target_leases: {
    id: string;
    target_id: string;
    user_id: string;
    level: string;
    session_id: string | null;
    purpose: string;
    machine_lease_id: string | null;
    started_at: Date;
    expires_at: Date;
    ended_at: Date | null;
    end_reason: string | null;
    ended_by: string | null;
  };
  ssh_target_audit: {
    id: Generated<string>;
    lease_id: string;
    at: Generated<Date>;
    class: string;
    program: string;
    outcome: string | null;
  };
  ssh_target_events: {
    id: Generated<string>;
    target_id: string;
    at: Generated<Date>;
    actor_id: string | null;
    action: string;
    details: string;
  };
};

export type SshDb = Kysely<SshTables>;

export interface SshTargetRecord {
  readonly id: string;
  readonly projectId: string;
  readonly ownerId: string;
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly credentialSecret: string;
  readonly hostKey: { readonly type: string; readonly blob: string; readonly fingerprint: string };
  readonly viaMachineId: string;
  readonly viaRoot: string;
  readonly readCommands: readonly string[];
  readonly createdAt: Date;
  readonly disabledAt: Date | null;
}

export interface SshLeaseRecord {
  readonly id: string;
  readonly targetId: string;
  readonly userId: string;
  readonly level: SshLevel;
  readonly sessionId: string | null;
  readonly purpose: string;
  readonly machineLeaseId: string | null;
  readonly startedAt: Date;
  readonly expiresAt: Date;
  readonly endedAt: Date | null;
  readonly endReason: string | null;
}

const strings = (value: unknown): readonly string[] => {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(parsed) ? parsed.filter((each): each is string => typeof each === 'string') : [];
};

export const toTarget = (row: SshTables['ssh_targets']): SshTargetRecord => ({
  id: row.id,
  projectId: row.project_id,
  ownerId: row.owner_id,
  name: row.name,
  host: row.host,
  port: row.port,
  username: row.username,
  credentialSecret: row.credential_secret,
  hostKey: { type: row.host_key_type, blob: row.host_key_blob, fingerprint: row.host_key_fingerprint },
  viaMachineId: row.via_machine_id,
  viaRoot: row.via_root,
  readCommands: strings(row.read_commands),
  createdAt: row.created_at,
  disabledAt: row.disabled_at,
});

export const toSshLease = (row: SshTables['ssh_target_leases']): SshLeaseRecord => ({
  id: row.id,
  targetId: row.target_id,
  userId: row.user_id,
  level: row.level === 'write' ? 'write' : 'read',
  sessionId: row.session_id,
  purpose: row.purpose,
  machineLeaseId: row.machine_lease_id,
  startedAt: row.started_at,
  expiresAt: row.expires_at,
  endedAt: row.ended_at,
  endReason: row.end_reason,
});

const toSubject = (kind: string, id: string | null): RuleSubject =>
  kind === 'everyone' || id === null ? { kind: 'everyone' } : { kind: kind === 'org' ? 'org' : 'user', id };

export const toSshRule = (row: SshTables['ssh_target_rules']): SshRule => ({
  id: row.id,
  subject: toSubject(row.subject_kind, row.subject_id),
  effect: row.effect === 'deny' ? 'deny' : 'grant',
  level: row.level === 'write' ? 'write' : 'read',
});

/** Ids are UUIDs: anything else names no row (and never reaches the old hosted database, which would refuse to compare it). */
export const isUuid = (id: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

export async function getTarget(db: SshDb, id: string): Promise<SshTargetRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.selectFrom('ssh_targets').selectAll().where('id', '=', id).executeTakeFirst();
  return row === undefined ? null : toTarget(row);
}

export async function listTargets(db: SshDb, projectId?: string): Promise<readonly SshTargetRecord[]> {
  let query = db.selectFrom('ssh_targets').selectAll();
  if (projectId !== undefined) query = query.where('project_id', '=', projectId);
  return (await query.orderBy('created_at').orderBy('id').execute()).map(toTarget);
}

export async function rulesOfTarget(db: SshDb, targetId: string): Promise<readonly SshRule[]> {
  return (
    await db
      .selectFrom('ssh_target_rules')
      .selectAll()
      .where('target_id', '=', targetId)
      .orderBy('created_at')
      .execute()
  ).map(toSshRule);
}

export async function openSshLeases(db: SshDb, targetId?: string): Promise<readonly SshLeaseRecord[]> {
  let query = db.selectFrom('ssh_target_leases').selectAll().where('ended_at', 'is', null);
  if (targetId !== undefined) query = query.where('target_id', '=', targetId);
  return (await query.orderBy('started_at').execute()).map(toSshLease);
}

export async function logSshEvent(
  db: SshDb,
  targetId: string,
  actorId: string | null,
  action: string,
  details: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  await db
    .insertInto('ssh_target_events')
    .values({ target_id: targetId, actor_id: actorId, action, details: JSON.stringify(details) })
    .execute();
}

export async function sshAudit(
  db: SshDb,
  leaseId: string,
): Promise<readonly { readonly class: string; readonly program: string; readonly outcome: string | null }[]> {
  return db
    .selectFrom('ssh_target_audit')
    .select(['class', 'program', 'outcome'])
    .where('lease_id', '=', leaseId)
    .orderBy('id')
    .execute();
}
