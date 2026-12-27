/** The spend tripwire's tables (./migrations/0001_spend_tripwire.sql, 0002), its defaults and the rules it follows. */
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { SpendTripwireContributor, SpendTripwireRule } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

type Json<T> = ColumnType<T, string, string>;
/** A numeric column: pg answers a string, written as a number. */
type Numeric = ColumnType<string, number, number>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type TripwireTables = {
  spend_tripwire_settings: {
    org_id: string;
    factor: Numeric;
    floor_usd_per_hour: Numeric;
    window_ms: number;
    baseline_ms: number;
    enabled: boolean;
    rules: ColumnType<readonly SpendTripwireRule[] | string | null, string | null, string | null>;
    resume_grace_minutes: ColumnType<number, number | undefined, number>;
    relative: ColumnType<boolean, boolean | undefined, boolean>;
    updated_by: string | null;
    updated_at: Date;
  };
  spend_tripwire_trips: {
    id: string;
    org_id: string;
    state: 'open' | 'resumed';
    rate_usd_per_hour: Numeric;
    baseline_usd_per_hour: Numeric;
    factor: Numeric;
    window_ms: number;
    paused_runs: number;
    attention_ids: Json<readonly string[]>;
    tripped_at: Date;
    resumed_at: Date | null;
    resumed_by: string | null;
    rule: ColumnType<TripRule | string | null, string | null, string | null>;
    billed_usd: ColumnType<string | null, number | null, number | null>;
    equivalent_usd: ColumnType<string | null, number | null, number | null>;
    contributors: ColumnType<readonly SpendTripwireContributor[] | string, string | undefined, string>;
    stopped_turns: ColumnType<readonly StoppedTurn[] | string, string | undefined, string>;
    grace_until: Date | null;
  };
};

export type TripwireDb = Kysely<CoreTables & TripwireTables>;
export const tripwireDb = (db: Kysely<CoreTables>): TripwireDb => db.$extendTables<TripwireTables>();
export type TripRow = Selectable<TripwireTables['spend_tripwire_trips']>;

export interface TripRule {
  readonly windowMinutes: number;
  readonly maxUsd: number;
}

export interface StoppedTurn {
  readonly sessionId: string;
  readonly title: string;
}

export interface TripwireSettings {
  readonly enabled: boolean;
  /** The rolling-window rules (billed spend of `maxUsd` or more in any `windowMinutes` trips). */
  readonly rules: readonly SpendTripwireRule[];
  /** After a resume: no trip for this long, and only spend after the resume counts from then on. */
  readonly resumeGraceMinutes: number;
  /** The old rule (`factor` x the normal rate over `windowMs`, above the floor) is checked too. */
  readonly relative: boolean;
  readonly factor: number;
  readonly floorUsdPerHour: number;
  readonly windowMs: number;
  readonly baselineMs: number;
}

/**
 * $15 billed in any 15 minutes or $40 in any 60 (spend tripwire research 2026-12-02, owner-approved): 3.4x and 4.9x the
 * largest billed windows of ordinary use. The fast rule catches an uncached loop within about three minutes, the slow
 * one a cached loop within about 80; neither trips on anything in the ledger's history.
 */
export const DEFAULT_RULES: readonly SpendTripwireRule[] = [
  { id: 'fast', windowMinutes: 15, maxUsd: 15, enabled: true },
  { id: 'sustained', windowMinutes: 60, maxUsd: 40, enabled: true },
];

/**
 * The defaults: the two rules on billed spend, 30 minutes' grace after a resume. The old rule's settings (four times
 * the normal rate over 15 minutes, never below $5 an hour) are kept for an admin who turns it on; it is off.
 */
export const DEFAULT_TRIPWIRE: TripwireSettings = {
  enabled: true,
  rules: DEFAULT_RULES,
  resumeGraceMinutes: 30,
  relative: false,
  factor: 4,
  floorUsdPerHour: 5,
  windowMs: 15 * 60_000,
  baselineMs: 24 * 3_600_000,
};

export interface TripwireRules {
  /** The rate is compared with factor × baseline (a mutant never compares the threshold: any rate over the floor trips). */
  readonly comparesThreshold: boolean;
  /** A trip parks the organisation's running work and stops its live turns (a mutant only records the trip). */
  readonly pausesAgents: boolean;
}

export const TRIPWIRE_RULES: TripwireRules = { comparesThreshold: true, pausesAgents: true };

export const jsonOf = <T>(value: T | string): T => (typeof value === 'string' ? (JSON.parse(value) as T) : value);
