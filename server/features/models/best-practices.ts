/**
 * Best-practice notes per model (2026-12-13): an organisation's notes, one per catalogue model id, kept beside the ladder
 * (`ai_model_best_practices`, migration 0007; none: the shipped notes below). Writing them needs `org.manage`, like the
 * ladder. An agent that starts workers reads them in `list_models` and in `start_subagent`'s answer
 * (../sessions/worker-models.ts). Any model id is taken (a model of the person's own accounts may not be shipped).
 */
import type { Kysely } from 'kysely';
import type {
  ModelBestPractice,
  ModelBestPractices,
  SetModelBestPracticesRequest,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, validation } from '../../core/errors.ts';
import type { Actor } from '../accounts/service.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type BestPracticeTables = {
  ai_model_best_practices: { org_id: string; notes: unknown; updated_at: Date };
};

const table = (db: Kysely<CoreTables>) => db.$extendTables<BestPracticeTables>();

const QWEN_3_8 =
  'Tends to overthink: low effort is usually right, none only for purely mechanical steps. Give it one small ' +
  'deliverable at a time, with exact file paths and types. Tell it to edit the files in place, not to write patches ' +
  'to a scratch folder. Check its edits yourself.';
const QWEN_4 =
  'Thinks briefly even at high effort: medium or high is fine for real work. None skips thinking entirely and got a ' +
  'simple trick question wrong in testing, so use none only for mechanical steps.';

const noted = (text: string, ids: readonly string[]): ModelBestPractice[] => ids.map((modelId) => ({ modelId, text }));

/** The shipped notes (measured 2026-12-13 on the GPU fleet): one per model id, each mode of a model listed. */
export const SHIPPED_BEST_PRACTICES: readonly ModelBestPractice[] = [
  ...noted(QWEN_3_8, [
    'openai/qwen3.8-27b',
    'openai/qwen3.8-27b-128k',
    'openai/qwen3.8-27b-75k',
    'openai/qwen3.8-27b-25k',
    'openai/qwen3.8-27b-utility',
  ]),
  ...noted(QWEN_4, ['openai/qwen4-35b-a3b', 'openai/qwen4-35b-a3b-128k', 'openai/qwen4-35b-a3b-1m']),
];

/** The organisation's notes (the tenant's connection picks the organisation), or the shipped ones. */
export async function getBestPractices(db: Kysely<CoreTables>): Promise<ModelBestPractices> {
  const row = await table(db).selectFrom('ai_model_best_practices').select('notes').executeTakeFirst();
  if (row === undefined) return { notes: SHIPPED_BEST_PRACTICES, custom: false };
  return { notes: row.notes as readonly ModelBestPractice[], custom: true };
}

/** Each model's note by its id, for the worker tools. */
export async function bestPracticeMap(db: Kysely<CoreTables>): Promise<ReadonlyMap<string, string>> {
  const { notes } = await getBestPractices(db);
  return new Map(notes.map((note) => [note.modelId, note.text]));
}

export async function setBestPractices(
  db: Kysely<CoreTables>,
  actor: Actor,
  now: Date,
  body: SetModelBestPracticesRequest,
): Promise<ModelBestPractices> {
  if (!actor.manager) throw forbidden('Only an organisation manager may change the models’ best practices.');
  if (body.notes.length === 0) {
    await table(db).deleteFrom('ai_model_best_practices').execute();
    return { notes: SHIPPED_BEST_PRACTICES, custom: false };
  }
  const notes = body.notes.map((note) => ({ modelId: note.modelId, text: note.text.trim() }));
  const twice = notes.findIndex((note, index) => notes.findIndex((other) => other.modelId === note.modelId) < index);
  if (twice >= 0) throw validation(`Note ${String(twice + 1)} (modelId): this model already has a note.`);
  const json = JSON.stringify(notes);
  await table(db)
    .insertInto('ai_model_best_practices')
    .values({ org_id: actor.orgId, notes: json, updated_at: now })
    .onConflict((conflict) => conflict.column('org_id').doUpdateSet({ notes: json, updated_at: now }))
    .execute();
  return { notes, custom: true };
}
