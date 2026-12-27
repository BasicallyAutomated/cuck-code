/**
 * A project's own quality switches (./migrations/0001_quality_settings.sql): read, written and shown. The resolver is
 * the runtime's (`resolveQualitySwitches`: the run's arm, then the project's values, then the tiered defaults); this
 * file only stores the project's values and turns the result into the contract's view.
 */
import {
  cleanQualitySwitches,
  QUALITY_ITEMS,
  resolveQualitySwitches,
  type QualityArm,
  type QualitySwitchKey,
  type QualitySwitches,
  type ResolvedQuality,
} from '@cuckcode/agent-runtime/quality';
import type { ColumnType, Kysely } from 'kysely';
import type { CodeProjectQuality, SetCodeProjectQualityRequest } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

type Json<T> = ColumnType<T, string, string>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type QualityTables = {
  quality_settings: {
    org_id: string;
    project_id: string;
    switches: Json<Partial<QualitySwitches>>;
    updated_by: string | null;
    updated_at: Date;
  };
};

export const qualityDb = (db: Kysely<CoreTables>): Kysely<CoreTables & QualityTables> =>
  db.$extendTables<QualityTables>();

export interface ProjectKeys {
  readonly orgId: string;
  readonly projectId: string;
}

export interface StoredQuality {
  readonly switches: Partial<QualitySwitches>;
  readonly updatedAt: Date | null;
}

const NONE: StoredQuality = { switches: {}, updatedAt: null };

/** The project's own values (only known switches; none when it never set one). */
export async function readProjectQuality(db: Kysely<CoreTables>, keys: ProjectKeys): Promise<StoredQuality> {
  const row = await qualityDb(db)
    .selectFrom('quality_settings')
    .select(['switches', 'updated_at'])
    .where('org_id', '=', keys.orgId)
    .where('project_id', '=', keys.projectId)
    .executeTakeFirst();
  if (row === undefined) return NONE;
  return { switches: cleanQualitySwitches(row.switches), updatedAt: row.updated_at };
}

/** Applies a change: a value sets the switch, null removes it (back to the default). Returns the stored values. */
export async function writeProjectQuality(
  db: Kysely<CoreTables>,
  keys: ProjectKeys,
  change: SetCodeProjectQualityRequest['switches'],
  userId: string,
  now: Date,
): Promise<StoredQuality> {
  const current = await readProjectQuality(db, keys);
  const next: Partial<Record<QualitySwitchKey, boolean>> = {};
  for (const item of QUALITY_ITEMS) {
    const asked = change[item.key];
    // Absent: unchanged; null: back to the default (left out); a value: the project's own.
    const value = asked === undefined ? current.switches[item.key] : asked;
    if (value !== undefined && value !== null) next[item.key] = value;
  }
  const json = JSON.stringify(next);
  await qualityDb(db)
    .insertInto('quality_settings')
    .values({ org_id: keys.orgId, project_id: keys.projectId, switches: json, updated_by: userId, updated_at: now })
    .onConflict((conflict) =>
      conflict.columns(['org_id', 'project_id']).doUpdateSet({ switches: json, updated_by: userId, updated_at: now }),
    )
    .execute();
  return { switches: next, updatedAt: now };
}

/** The contract's view of a resolution. */
export function qualityView(
  projectId: string,
  stored: StoredQuality,
  arm: QualityArm | null,
  canChange: boolean,
): CodeProjectQuality {
  const resolved: ResolvedQuality = resolveQualitySwitches({ project: stored.switches, arm });
  return {
    projectId,
    switches: QUALITY_ITEMS.map((item) => ({
      key: item.key,
      rank: item.rank,
      tier: item.tier,
      on: resolved.switches[item.key],
      from: resolved.from[item.key],
      defaultOn: item.on,
    })),
    arm: arm?.name ?? null,
    canChange,
    updatedAt: stored.updatedAt?.toISOString() ?? null,
  };
}
