/**
 * Extra instructions for one model (2026-11-26; migration 0006):
 * one text per organisation and model, set in Lab › Models by an organisation manager, and added to the system prompt
 * of every turn that model answers, after the app's own instructions (../sessions/service.ts → the runtime's
 * `modelInstructions`). It sits in the system prompt, so it is the same bytes every turn the model is the same: the
 * prompt cache keeps it. Any model id is taken (a model of the person's own accounts may not be in the shipped
 * catalogue); one that never answers simply never uses its text.
 */
import type { Kysely } from 'kysely';
import type { ModelInstructionList, SetModelInstructionRequest } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden } from '../../core/errors.ts';
import type { Actor } from '../accounts/service.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type ModelInstructionTables = {
  ai_model_instructions: { org_id: string; model_id: string; instructions: string; updated_at: Date };
};

const table = (db: Kysely<CoreTables>) => db.$extendTables<ModelInstructionTables>();

/** Every model of the organisation that has extra instructions. */
export async function listModelInstructions(db: Kysely<CoreTables>, orgId: string): Promise<ModelInstructionList> {
  const rows = await table(db)
    .selectFrom('ai_model_instructions')
    .selectAll()
    .where('org_id', '=', orgId)
    .orderBy('model_id')
    .execute();
  return {
    entries: rows.map((row) => ({
      modelId: row.model_id,
      instructions: row.instructions,
      updatedAt: new Date(row.updated_at).toISOString(),
    })),
  };
}

/** The model's extra instructions in the organisation, or null for none. */
export async function modelInstructionsOf(
  db: Kysely<CoreTables>,
  orgId: string | null,
  modelId: string,
): Promise<string | null> {
  let query = table(db).selectFrom('ai_model_instructions').select('instructions').where('model_id', '=', modelId);
  if (orgId !== null) query = query.where('org_id', '=', orgId);
  const row = await query.executeTakeFirst();
  const text = row?.instructions.trim() ?? '';
  return text === '' ? null : text;
}

/** Sets (or, with null or blank, removes) a model's extra instructions: an organisation manager only. */
export async function setModelInstruction(
  db: Kysely<CoreTables>,
  actor: Actor,
  now: Date,
  body: SetModelInstructionRequest,
): Promise<ModelInstructionList> {
  if (!actor.manager) throw forbidden('Only an organisation manager may set a model’s instructions.');
  const text = body.instructions?.trim() ?? '';
  if (text === '') {
    await table(db)
      .deleteFrom('ai_model_instructions')
      .where('org_id', '=', actor.orgId)
      .where('model_id', '=', body.modelId)
      .execute();
    return listModelInstructions(db, actor.orgId);
  }
  await table(db)
    .insertInto('ai_model_instructions')
    .values({ org_id: actor.orgId, model_id: body.modelId, instructions: text, updated_at: now })
    .onConflict((conflict) =>
      conflict.columns(['org_id', 'model_id']).doUpdateSet({ instructions: text, updated_at: now }),
    )
    .execute();
  return listModelInstructions(db, actor.orgId);
}

/** How the instructions sit in the system prompt: said to be the person's, for this model. */
export function modelInstructionsSection(modelId: string, text: string): string {
  return `Instructions the person set for this model (${modelId}), on top of everything above:\n${text}`;
}
