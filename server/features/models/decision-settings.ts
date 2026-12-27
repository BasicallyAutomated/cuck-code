/**
 * The optional decision models (2026-11-24, docs/design/decision-models.md): which one answers for the ladder
 * router and for Auto's reviewer, and the confidence it must reach (`ai_decision_models`, one row per organisation and
 * role; no row: the ordinary model answers). Writing needs `org.manage`. This file only stores and reads.
 */
import { catalogueOf, DECISION_CONFIDENCE_DEFAULT, isDecisionModel } from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type { DecisionRole, DecisionSetting, SetDecisionModelRequest } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, validation } from '../../core/errors.ts';
import type { Actor } from '../accounts/service.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type DecisionTables = {
  ai_decision_models: { org_id: string; role: DecisionRole; model_id: string; threshold: number; updated_at: Date };
};

const table = (db: Kysely<CoreTables>) => db.$extendTables<DecisionTables>();

export const THRESHOLD_MIN = 0.5;
export const THRESHOLD_MAX = 0.99;
const NONE: DecisionSetting = { modelId: null, threshold: DECISION_CONFIDENCE_DEFAULT };

/** Both roles' settings (a role with no row is `NONE`). */
export async function decisionSettings(
  db: Kysely<CoreTables>,
): Promise<{ readonly router: DecisionSetting; readonly reviewer: DecisionSetting }> {
  const rows = await table(db).selectFrom('ai_decision_models').selectAll().execute();
  const of = (role: DecisionRole): DecisionSetting => {
    const row = rows.find((candidate) => candidate.role === role);
    return row === undefined ? NONE : { modelId: row.model_id, threshold: row.threshold };
  };
  return { router: of('router'), reviewer: of('reviewer') };
}

export async function setDecisionModel(
  db: Kysely<CoreTables>,
  actor: Actor,
  now: Date,
  body: SetDecisionModelRequest,
): Promise<void> {
  if (!actor.manager) throw forbidden('Only an organisation manager may choose a decision model.');
  const rows = table(db);
  if (body.modelId === null) {
    await rows.deleteFrom('ai_decision_models').where('role', '=', body.role).execute();
    return;
  }
  const entry = catalogueOf().get(body.modelId);
  if (entry === undefined || !isDecisionModel(entry)) throw validation('This is not a decision model.');
  const kept = (await decisionSettings(db))[body.role].threshold;
  const threshold = body.threshold ?? kept;
  if (!Number.isFinite(threshold) || threshold < THRESHOLD_MIN || threshold > THRESHOLD_MAX)
    throw validation('The confidence is between 0.5 and 0.99.');
  const modelId = body.modelId;
  await rows
    .insertInto('ai_decision_models')
    .values({ org_id: actor.orgId, role: body.role, model_id: modelId, threshold, updated_at: now })
    .onConflict((conflict) =>
      conflict.columns(['org_id', 'role']).doUpdateSet({ model_id: modelId, threshold, updated_at: now }),
    )
    .execute();
}
