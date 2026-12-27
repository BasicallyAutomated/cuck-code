/**
 * A message's versions (one chat, step 14d, re-typed from cc/edit-branches 980651564; 2026-12-02, kept by decision D1 2026-12-09).
 *
 * A session's conversation is a line of turns, and an edit, a resend or a regenerate is a rewind to before a turn and a
 * new turn in its place (./rewind.ts). Nothing is deleted, so the turns form a tree:
 *  - every turn keeps the turn it followed when it started (`parent_turn_id`, `ROOT_TURN` for a first one; migration
 *    0032). A turn's VERSIONS are the turns that follow the same turn, oldest first; the one in the conversation now
 *    is the version on show. Only the person's words carry them (`Message.versions`, ids `<turn>:in`).
 *  - the turns a rewind takes out share one `left_by`: they are the following conversation of the version that went.
 *
 * SWITCHING to another version (`switchCodeMessageVersion`) takes the version on show and everything after it out (a
 * rewind), and brings the chosen version back with the turns that left with it. The runtime journal hears both (a
 * `rewind`, then a `restore`), so the next turn's history is the conversation on show; Claude Code continues a fork of
 * its own conversation through the newest turn it ran (./claude-rewind.ts), else a fresh one with the summary handoff;
 * Codex and OpenCode start fresh with that handoff. Refused while a reply runs and while the session is open in its
 * terminal, as a rewind is.
 */
import { randomUUID } from 'node:crypto';
import type { MessageVersions, SwitchCodeMessageVersionResult } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { liveTurnsOf } from './live.ts';
import { resolveTurnId, rewindConversation, takeOut } from './rewind.ts';
import { ownerOf, sessionFor } from './service.ts';
import { asOwner, pgSessionStore, ROOT_TURN, type SessionOwner } from './store.ts';
import { isInTerminal } from './terminal/registry.ts';

/** The versions of each of `turnIds` that has more than one (ids `<turn>:in`, oldest first), by turn id. */
export async function versionsOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  turnIds: readonly string[],
): Promise<ReadonlyMap<string, MessageVersions>> {
  if (turnIds.length === 0) return new Map();
  const rows = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_turns')
      .select(['id', 'parent_turn_id'])
      .where('session_id', '=', sessionId)
      .where('parent_turn_id', 'in', (inner) =>
        inner
          .selectFrom('agent_turns')
          .select('parent_turn_id')
          .where('session_id', '=', sessionId)
          .where('id', 'in', [...turnIds])
          .where('parent_turn_id', 'is not', null),
      )
      .orderBy('started_at', 'asc')
      .orderBy('id', 'asc')
      .execute(),
  );
  const byParent = new Map<string, string[]>();
  for (const row of rows) {
    if (row.parent_turn_id === null) continue;
    const siblings = byParent.get(row.parent_turn_id) ?? [];
    siblings.push(row.id);
    byParent.set(row.parent_turn_id, siblings);
  }
  const versions = new Map<string, MessageVersions>();
  for (const siblings of byParent.values()) {
    if (siblings.length < 2) continue;
    const ids = siblings.map((id) => `${id}:in`);
    for (const [index, id] of siblings.entries()) if (turnIds.includes(id)) versions.set(id, { ids, index });
  }
  return versions;
}

/** Shows the version `messageId` names (the person's words `<turn>:in`, or its reply) in place of the one on show. */
export async function switchVersion(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  messageId: string,
): Promise<SwitchCodeMessageVersionResult> {
  await sessionFor(services, principal, sessionId);
  if (liveTurnsOf(services).running(sessionId) !== null)
    throw conflict('This session is answering: stop it before you switch versions.');
  if (isInTerminal(services, sessionId))
    throw conflict('This session is open in its terminal: end the terminal session before you switch versions.');
  const owner = ownerOf(principal);
  const turnId = await resolveTurnId(services, owner, sessionId, messageId);
  const target = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_turns')
      .select(['id', 'parent_turn_id', 'left_by', 'rewound_at', 'cleared_at'])
      .where('session_id', '=', sessionId)
      .where('id', '=', turnId)
      .executeTakeFirst(),
  );
  if (target === undefined) throw notFound('The message');
  // A cleared turn (./clear.ts) stays behind the divider: a clear is not a version to switch back to.
  if (target.cleared_at !== null) throw validation('This message was cleared from the conversation.');
  const store = pgSessionStore({ services, owner, newId: randomUUID });
  const turns = await store.listTurns(sessionId, { limit: 1000 });
  // Already on show: nothing changes.
  if (target.rewound_at === null) return { continues: null };
  // It goes where the turn it follows stands now: that turn must be on show (the first place for a first turn).
  const parent = target.parent_turn_id;
  const at = parent === ROOT_TURN ? 0 : turns.findIndex((turn) => turn.id === parent) + 1;
  if (parent === null || (parent !== ROOT_TURN && at === 0))
    throw validation('This version follows a part of the conversation that is not on show.');
  const from = turns[at]?.id ?? null;
  await takeOut(services, owner, sessionId, turns, at);
  // The chosen version and the turns that left the conversation with it.
  const back = await asOwner(services, owner, (db) =>
    db
      .updateTable('agent_turns')
      .set({ rewound_at: null, left_by: null })
      .where('session_id', '=', sessionId)
      .where((eb) => (target.left_by === null ? eb('id', '=', target.id) : eb('left_by', '=', target.left_by)))
      .returning('id')
      .execute(),
  );
  const kept = await store.listTurns(sessionId, { limit: 1000 });
  const continues = await rewindConversation(
    services,
    owner,
    sessionId,
    { fromTurnId: from, restored: back.map((row) => row.id) },
    kept,
  );
  return { continues };
}
