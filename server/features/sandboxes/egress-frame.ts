/**
 * The runner's `egress` frames (A4b.3; runner/src/egress/log.ts): a batch of egress log lines and how many the
 * runner had to drop while its link was down. The link checks the shape strictly (a malformed frame closes it, as
 * every other malformed frame does); what the lines MEAN is the sandbox-egress module's.
 */
import { CODE_EGRESS_CANARY_WHERE, CODE_EGRESS_REASONS } from '../../../src/api/contract/index.ts';
import { EGRESS_CLIENTS, type EgressLogEntry } from '../../../runner/src/egress/log.ts';

export interface EgressFrame {
  readonly entries: readonly EgressLogEntry[];
  readonly dropped: number;
}

const MAX_BATCH = 500;
const text = (value: unknown, max: number): boolean => typeof value === 'string' && value.length <= max;
const whole = (value: unknown, max = Number.MAX_SAFE_INTEGER): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;

function isEntry(value: unknown): value is EgressLogEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    text(entry['requestId'], 64) &&
    text(entry['sandboxId'], 64) &&
    text(entry['projectId'], 64) &&
    text(entry['method'], 16) &&
    text(entry['host'], 260) &&
    whole(entry['port'], 65535) &&
    (entry['route'] === null || text(entry['route'], 32)) &&
    (entry['decision'] === 'allowed' || entry['decision'] === 'refused') &&
    (CODE_EGRESS_REASONS as readonly unknown[]).includes(entry['reason']) &&
    (entry['status'] === null || whole(entry['status'], 999)) &&
    whole(entry['bytesUp']) &&
    whole(entry['bytesDown']) &&
    (entry['canary'] === null || (CODE_EGRESS_CANARY_WHERE as readonly unknown[]).includes(entry['canary'])) &&
    text(entry['startedAt'], 40) &&
    !Number.isNaN(Date.parse(entry['startedAt'] as string)) &&
    whole(entry['durationMs']) &&
    // A4b.2: an older runner sends no `client`.
    (entry['client'] === undefined ||
      entry['client'] === null ||
      (EGRESS_CLIENTS as readonly unknown[]).includes(entry['client']))
  );
}

/** The frame, or null when it is not one (the caller closes the link). */
export function parseEgressFrame(record: Readonly<Record<string, unknown>>): EgressFrame | null {
  const entries = record['egress'];
  const dropped = record['dropped'] ?? 0;
  if (!Array.isArray(entries) || entries.length > MAX_BATCH || !whole(dropped)) return null;
  if (!entries.every(isEntry)) return null;
  return { entries, dropped: dropped as number };
}
