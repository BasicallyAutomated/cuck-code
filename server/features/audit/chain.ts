/**
 * The audit hash chain's format. An event's hash is the hex SHA-256 of the UTF-8 JSON array
 *
 *   ["audit.v1", orgId, seq, at, action, actorId, actorName, targetKind, targetId, targetLabel, ipAddress, details,
 *    prevHash]
 *
 * with `at` as an ISO-8601 UTC timestamp in milliseconds, `ipAddress` a string or null, `details` with its object
 * keys sorted (recursively), and `prevHash` the previous event's hash (GENESIS for the first). Anyone holding an
 * export and this description can re-check it; changing the format means a new version tag, never a silent edit
 * (old events keep verifying under theirs).
 */
import { createHash } from 'node:crypto';

export const CHAIN_VERSION = 'audit.v1';
export const GENESIS = '0'.repeat(64);

export interface ChainedFields {
  readonly orgId: string;
  readonly seq: number;
  readonly at: Date;
  readonly action: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly targetKind: string;
  readonly targetId: string;
  readonly targetLabel: string;
  readonly ipAddress: string | null;
  readonly details: unknown;
}

/** `value` with every object's keys sorted, so equal data always serialises the same (jsonb does not keep order). */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

export function chainHash(fields: ChainedFields, prevHash: string): string {
  const material = [
    CHAIN_VERSION,
    fields.orgId,
    fields.seq,
    fields.at.toISOString(),
    fields.action,
    fields.actorId,
    fields.actorName,
    fields.targetKind,
    fields.targetId,
    fields.targetLabel,
    fields.ipAddress,
    canonical(fields.details),
    prevHash,
  ];
  return createHash('sha256').update(JSON.stringify(material), 'utf8').digest('hex');
}
