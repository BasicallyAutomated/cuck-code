/**
 * The assistants' table (./migrations) and its contract view. An assistant is its owner's: every read names the owner
 * (`assistantOr404`, `ownAssistant`), so anyone else's answers `not_found` (or null for a turn). A chat's turn reads
 * the one it picked (`pickedAssistant`) and opens with its instructions (`assistantSections`, ../sessions/turn-context.ts).
 */
import type { ContextSection } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import type { Assistant } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type AssistantsTables = {
  assistants: {
    id: string;
    org_id: string;
    owner_id: string;
    name: string;
    description: string;
    instructions: string;
    model_id: string | null;
    /** Written as JSON text; read back parsed. */
    tool_ids: string | readonly string[];
    knowledge_base_ids: string | readonly string[];
    created_at: Date | string;
    updated_at: Date | string;
  };
};

export type AssistantsDb = Kysely<CoreTables & AssistantsTables>;
export type AssistantRow = AssistantsTables['assistants'];

export const assistantsDb = (db: Kysely<CoreTables>): AssistantsDb => db.$extendTables<AssistantsTables>();

const iso = (value: Date | string): string => new Date(value).toISOString();

/** A stored id list (JSON text, or parsed). */
export function idsOf(stored: string | readonly string[]): readonly string[] {
  const parsed: unknown = typeof stored === 'string' ? JSON.parse(stored) : stored;
  return Array.isArray(parsed) ? parsed.filter((one): one is string => typeof one === 'string') : [];
}

export function assistantView(row: AssistantRow): Assistant {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    modelId: row.model_id,
    toolIds: idsOf(row.tool_ids),
    knowledgeBaseIds: idsOf(row.knowledge_base_ids),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** The owner's assistant, or null (anyone else's, or a gone one). */
export async function ownAssistant(db: AssistantsDb, ownerId: string, id: string): Promise<AssistantRow | null> {
  if (!isUuid(id)) return null;
  const row = await db
    .selectFrom('assistants')
    .selectAll()
    .where('id', '=', id)
    .where('owner_id', '=', ownerId)
    .executeTakeFirst();
  return row ?? null;
}

/** The owner's assistant, or `not_found`. */
export async function assistantOr404(db: AssistantsDb, ownerId: string, id: string): Promise<AssistantRow> {
  const row = await ownAssistant(db, ownerId, id);
  if (row === null) throw notFound('The assistant');
  return row;
}

/** The chat's picked assistant as a turn reads it, or null (none, a gone one, anyone else's, a build without it). */
export async function pickedAssistant(
  services: AppServices,
  ownerId: string,
  id: string | null,
): Promise<Assistant | null> {
  if (id === null || !moduleRuns(services, 'assistants')) return null;
  const row = await ownAssistant(assistantsDb(services.db), ownerId, id);
  return row === null ? null : assistantView(row);
}

/** The opening section a turn of a chat with `assistant` reads: its instructions (none when they are empty). */
export function assistantSections(assistant: Assistant | null): readonly ContextSection[] {
  if (assistant === null || assistant.instructions.trim() === '') return [];
  return [
    {
      kind: 'instructions',
      label: `Assistant: ${assistant.name}`,
      text:
        `The person chose the custom assistant "${assistant.name}" for this chat. Follow its instructions (the ` +
        `person's own words) unless they ask you to break the rules above:\n${assistant.instructions}`,
    },
  ];
}
