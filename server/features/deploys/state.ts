/**
 * The deploy protocol's record (./protocol.ts) on the engine's local disk, beside its journal (never NFS):
 * one JSON file, written whole to a temporary file, flushed and renamed into place, so a process the deploy kills
 * mid-write leaves the old record or the new one, never half of either. It outlives the process on purpose: the
 * process a deploy (or its rollback) puts in place reads it before any session starts.
 */
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import type { Coupling, SelfDeployFacts, Settled } from './protocol.ts';

export interface SelfDeployRecord {
  /** `pausing` before the job exists, `submitted` while it runs (or needs a person), `settled` after. */
  readonly phase: 'pausing' | 'submitted' | 'settled';
  readonly coupling: Coupling;
  readonly targetId: string;
  readonly version: string;
  readonly approvalId: string;
  readonly sessionId: string | null;
  readonly jobId: string | null;
  /** Whether the sessions are held while it runs. */
  readonly holds: boolean;
  readonly startedAt: string;
  readonly outcome: Settled | null;
  readonly reason: string | null;
  /** A `self` deploy's builds, commit count and migrations (D.7; absent for every other coupling). */
  readonly self?: SelfDeployFacts;
}

export interface SelfDeployStore {
  load(): SelfDeployRecord | null;
  save(record: SelfDeployRecord): void;
}

const PHASES = new Set(['pausing', 'submitted', 'settled']);
const COUPLINGS = new Set(['self', 'hub', 'target', 'none']);
const OUTCOMES = new Set(['deployed', 'rolled_back', 'aborted', 'needs_person']);

const text = (value: unknown): value is string => typeof value === 'string';
const textOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';

const isFacts = (value: unknown): value is SelfDeployFacts => {
  if (typeof value !== 'object' || value === null) return false;
  const f = value as Record<string, unknown>;
  return (
    text(f['from']) &&
    text(f['to']) &&
    typeof f['commitCount'] === 'number' &&
    Array.isArray(f['migrations']) &&
    f['migrations'].every(text) &&
    typeof f['reversible'] === 'boolean' &&
    (f['fromCommit'] === undefined || text(f['fromCommit'])) &&
    (f['toCommit'] === undefined || text(f['toCommit']))
  );
};

/** A record as read from disk, or null when it is not one (a damaged file is reported, never guessed at). */
export function parseRecord(value: unknown): SelfDeployRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const ok =
    text(r['phase']) &&
    PHASES.has(r['phase']) &&
    text(r['coupling']) &&
    COUPLINGS.has(r['coupling']) &&
    text(r['targetId']) &&
    text(r['version']) &&
    text(r['approvalId']) &&
    textOrNull(r['sessionId']) &&
    textOrNull(r['jobId']) &&
    typeof r['holds'] === 'boolean' &&
    text(r['startedAt']) &&
    (r['outcome'] === null || (text(r['outcome']) && OUTCOMES.has(r['outcome']))) &&
    textOrNull(r['reason']) &&
    (r['self'] === undefined || isFacts(r['self']));
  return ok ? (r as unknown as SelfDeployRecord) : null;
}

export function fileStore(file: string): SelfDeployStore {
  return {
    load() {
      if (!existsSync(file)) return null;
      const raw = readFileSync(file, 'utf8');
      const record = parseRecord(JSON.parse(raw) as unknown);
      // A record we cannot read could be an open deploy: refuse to guess that it is not.
      if (record === null) throw new Error(`the self-deploy record at ${file} is damaged; a person must look at it`);
      return record;
    },
    save(record) {
      const temporary = `${file}.tmp`;
      const fd = openSync(temporary, 'w', 0o600);
      try {
        writeSync(fd, JSON.stringify(record));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temporary, file);
    },
  };
}

export function memoryStore(): SelfDeployStore & { records: SelfDeployRecord[] } {
  const records: SelfDeployRecord[] = [];
  return {
    records,
    load: () => records.at(-1) ?? null,
    save(record) {
      records.push(record);
    },
  };
}
