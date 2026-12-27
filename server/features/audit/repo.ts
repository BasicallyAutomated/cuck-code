/** The audit module's tables (./migrations) and the row ⇄ contract mapping. */
import type { Kysely } from 'kysely';
import type { AuditAction, AuditEvent, AuditTargetKind } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type AuditTables = {
  audit_events: {
    id: string;
    org_id: string;
    seq: number;
    at: Date;
    action: AuditAction;
    actor_id: string;
    actor_name: string;
    target_kind: AuditTargetKind;
    target_id: string;
    target_label: string;
    ip_address: string | null;
    details: unknown;
    prev_hash: string;
    hash: string;
  };
  audit_heads: {
    org_id: string;
    seq: number;
    hash: string;
  };
};

/**
 * The organisation's name, which exports label themselves with: the columns of `orgs` both identities have (the orgs
 * module's table in the old hosted build, the local identity's in local mode), so the log never imports a cut module.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type OrgNames = {
  orgs: { id: string; name: string };
};

export type AuditDb = Kysely<CoreTables & OrgNames & AuditTables>;

export const auditDb = (db: Kysely<CoreTables>): AuditDb => db.$extendTables<OrgNames & AuditTables>();

export const AUDIT_COLUMNS = [
  'id',
  'at',
  'action',
  'actor_id',
  'actor_name',
  'target_kind',
  'target_id',
  'target_label',
  'ip_address',
] as const;

export interface AuditRow {
  readonly id: string;
  readonly at: Date;
  readonly action: AuditAction;
  readonly actor_id: string;
  readonly actor_name: string;
  readonly target_kind: AuditTargetKind;
  readonly target_id: string;
  readonly target_label: string;
  readonly ip_address: string | null;
}

export const toAuditEvent = (row: AuditRow): AuditEvent => ({
  id: row.id,
  at: row.at.toISOString(),
  action: row.action,
  actorId: row.actor_id,
  actorName: row.actor_name,
  targetKind: row.target_kind,
  targetId: row.target_id,
  targetLabel: row.target_label,
  ipAddress: row.ip_address,
});
