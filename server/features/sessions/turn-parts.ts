/**
 * A reply's documents, apps and sources on its session turn (one chat, lane 15d: the Chat tab's canvas survives on the
 * one chat; migration 0037; its sources since 17d). The `document` and `app` parts a reply carries are references (a
 * document's id and version, an app's), drawn as the canvas's cards and opened beside the chat; its `citation` parts are
 * the sources its words number, listed under it. A turn's own record holds what the runtime made, so these are kept
 * beside it, in the reply's order, and the transcript's pages carry them on the reply (./turn-extras.ts). The import of
 * the Chat tab's chats writes them (./chat-import.ts).
 */
import type { Kysely } from 'kysely';
import type { Message, MessagePart } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { asOwner, type SessionOwner } from './store.ts';

/** The part kinds a turn keeps beside it. */
export const TURN_PART_TYPES: ReadonlySet<string> = new Set(['document', 'app', 'citation']);

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type PartTables = {
  agent_turn_parts: { turn_id: string; session_id: string; position: number; part: unknown };
};

const partsDb = (db: Kysely<CoreTables>) => db.$extendTables<PartTables>();

/** Of `parts`, the ones a turn keeps beside it (documents, apps and sources), in order. */
export const keptParts = (parts: readonly { readonly type?: unknown }[]): MessagePart[] =>
  parts.filter((part) => typeof part.type === 'string' && TURN_PART_TYPES.has(part.type)) as MessagePart[];

/** The turn's kept parts become `parts` (none: removed). */
export async function setTurnParts(
  db: Kysely<CoreTables>,
  sessionId: string,
  turnId: string,
  parts: readonly MessagePart[],
): Promise<void> {
  const table = partsDb(db);
  await table.deleteFrom('agent_turn_parts').where('turn_id', '=', turnId).execute();
  if (parts.length === 0) return;
  await table
    .insertInto('agent_turn_parts')
    .values(
      parts.map((part, position) => ({ turn_id: turnId, session_id: sessionId, position, part: JSON.stringify(part) })),
    )
    .execute();
}

/** Each of `turnIds`' kept parts, in order, by turn id (none: absent). */
export async function turnParts(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  turnIds: readonly string[],
): Promise<ReadonlyMap<string, readonly MessagePart[]>> {
  if (turnIds.length === 0) return new Map();
  const rows = await asOwner(services, owner, (db) =>
    partsDb(db)
      .selectFrom('agent_turn_parts')
      .select(['turn_id', 'part'])
      .where('session_id', '=', sessionId)
      .where('turn_id', 'in', [...turnIds])
      .orderBy('turn_id')
      .orderBy('position')
      .execute(),
  );
  const found = new Map<string, MessagePart[]>();
  for (const row of rows) {
    const part = (typeof row.part === 'string' ? JSON.parse(row.part) : row.part) as MessagePart;
    found.set(row.turn_id, [...(found.get(row.turn_id) ?? []), part]);
  }
  return found;
}

/** A turn's reply (its id is the turn's) with the turn's kept parts after its own. */
export function withTurnParts(message: Message, parts: ReadonlyMap<string, readonly MessagePart[]>): Message {
  if (message.role !== 'assistant') return message;
  const kept = parts.get(message.id);
  return kept === undefined ? message : { ...message, parts: [...(message.parts ?? []), ...kept] };
}
