/**
 * Thresholds per project and per organisation (DESIGN § The supervisor: "a project or an organization can set the
 * thresholds"). Resolution is per key: the project's value, else the organisation's, else the default, so a project
 * that only tightens the stall time keeps its organisation's loop count. Every value is clamped to its bounds.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { json, supervisorDb } from './repo.ts';
import { DEFAULT_THRESHOLDS, THRESHOLD_BOUNDS, type SupervisorThresholds } from './rules.ts';

const KEYS = Object.keys(DEFAULT_THRESHOLDS) as (keyof SupervisorThresholds)[];

/** Keeps only known keys with numbers inside their bounds (out-of-range values are clamped, never stored raw). */
export function cleanThresholds(input: Readonly<Record<string, unknown>>): Partial<SupervisorThresholds> {
  const out: Partial<Record<keyof SupervisorThresholds, number>> = {};
  for (const key of KEYS) {
    const value = input[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const [min, max] = THRESHOLD_BOUNDS[key];
    out[key] = Math.min(max, Math.max(min, value));
  }
  return out;
}

export function merged(...layers: readonly Partial<SupervisorThresholds>[]): SupervisorThresholds {
  const out: Record<keyof SupervisorThresholds, number> = { ...DEFAULT_THRESHOLDS };
  for (const layer of layers) for (const key of KEYS) out[key] = layer[key] ?? out[key];
  return out;
}

export interface ThresholdLayers {
  readonly organisation: Partial<SupervisorThresholds>;
  readonly project: Partial<SupervisorThresholds>;
  readonly effective: SupervisorThresholds;
}

/** The two layers and what they resolve to. `db` is system scope (the tick) or the person's tenant transaction. */
export async function thresholdsFor(
  db: Kysely<CoreTables>,
  orgId: string | null,
  projectId: string,
): Promise<ThresholdLayers> {
  if (orgId === null) return { organisation: {}, project: {}, effective: DEFAULT_THRESHOLDS };
  const rows = await supervisorDb(db)
    .selectFrom('supervisor_thresholds')
    .select(['project_id', 'thresholds'])
    .where('org_id', '=', orgId)
    .where('project_id', 'in', ['', projectId])
    .execute();
  const layer = (id: string) => cleanThresholds(json(rows.find((row) => row.project_id === id)?.thresholds ?? {}));
  const organisation = layer('');
  const project = projectId === '' ? {} : layer(projectId);
  return { organisation, project, effective: merged(organisation, project) };
}

/** Replaces one layer (`projectId` '' is the organisation's own); an empty patch removes the layer's overrides. */
export async function saveThresholds(
  db: Kysely<CoreTables>,
  scope: { readonly orgId: string; readonly projectId: string; readonly userId: string; readonly at: Date },
  values: Readonly<Record<string, unknown>>,
): Promise<void> {
  const thresholds = JSON.stringify(cleanThresholds(values));
  await supervisorDb(db)
    .insertInto('supervisor_thresholds')
    .values({
      id: randomUUID(),
      org_id: scope.orgId,
      project_id: scope.projectId,
      thresholds,
      updated_by: scope.userId,
      updated_at: scope.at,
    })
    .onConflict((conflict) =>
      conflict.columns(['org_id', 'project_id']).doUpdateSet({
        thresholds,
        updated_by: scope.userId,
        updated_at: scope.at,
      }),
    )
    .execute();
}
