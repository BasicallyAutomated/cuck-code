/**
 * Finding a chat's own Claude Code conversation wherever it is on this server (2026-12-24, Coursework Main). A chat's resume rows name an account, and
 * removing an account removes them, though the account's folder, with the conversation in it, stays on disk: an
 * account removed and added again (its login had expired) left every chat it ran without its conversation. The turn
 * points (./claude-rewind.ts) name no account, so they still say which conversation the chat ran in last.
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppServices } from '../../core/module.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { accountFolders } from '../engines/sign-in.ts';
import { newestFirst, transcriptCopies, type TranscriptCopy } from './claude-transcript-copies.ts';
import { asOwner, type SessionOwner } from './store.ts';

/** An account's newest copy of a conversation (the account whose folder holds it, maybe one removed since). */
export interface ConversationCopy extends TranscriptCopy {
  readonly accountId: string;
}

const ACCOUNT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Every copy of the conversation under the organisation's account folders, removed accounts' too, newest first. */
export async function conversationCopies(
  services: AppServices,
  orgId: string,
  engineSessionId: string,
): Promise<readonly ConversationCopy[]> {
  const root = enginesRoot(services);
  const accounts = (await readdir(join(root, orgId)).catch(() => [] as string[])).filter((id) => ACCOUNT_ID.test(id));
  const copies: ConversationCopy[] = [];
  for (const accountId of accounts) {
    const newest = (await transcriptCopies(accountFolders(root, orgId, accountId).config, engineSessionId))[0];
    if (newest !== undefined) copies.push({ accountId, ...newest });
  }
  return copies.sort(newestFirst);
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type PointTables = {
  engine_claude_turn_points: { session_id: string; turn_id: string; engine_session_id: string; updated_at: Date };
  engine_claude_sessions: { session_id: string; account_id: string; engine_session_id: string; updated_at: Date };
};

/**
 * The conversation the chat ran in last, when its newest resume row does not lead to it: the one its newest turn still
 * in the chat (not rewound, not cleared) ended in, or that row's own when nothing is newer, and the account holding its
 * newest copy. Null when the row leads there already, or no copy is on this server.
 */
export async function conversationLeftBehind(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<{ readonly accountId: string; readonly engineSessionId: string } | null> {
  if (owner.orgId === null) return null;
  const { point, rows } = await asOwner(services, owner, async (db) => {
    const tables = db.$extendTables<PointTables>();
    return {
      point: await tables
        .selectFrom('engine_claude_turn_points as point')
        .innerJoin('agent_turns as turn', 'turn.id', 'point.turn_id')
        .select(['point.engine_session_id', 'point.updated_at'])
        .where('point.session_id', '=', sessionId)
        .where('turn.session_id', '=', sessionId)
        .where('turn.rewound_at', 'is', null)
        .where('turn.cleared_at', 'is', null)
        .orderBy('point.updated_at', 'desc')
        .limit(1)
        .executeTakeFirst(),
      rows: await tables
        .selectFrom('engine_claude_sessions')
        .select(['account_id', 'engine_session_id', 'updated_at'])
        .where('session_id', '=', sessionId)
        .orderBy('updated_at', 'desc')
        .execute(),
    };
  });
  const newest = rows[0];
  const ranLast =
    point !== undefined &&
    (newest === undefined || new Date(point.updated_at).getTime() >= new Date(newest.updated_at).getTime())
      ? point.engine_session_id
      : newest?.engine_session_id;
  if (ranLast === undefined) return null;
  const copies = await conversationCopies(services, owner.orgId, ranLast);
  const best = copies[0];
  if (best === undefined) return null;
  if (newest?.engine_session_id === ranLast) {
    // The row's own copy stands, unless it is gone or an account removed since has a newer one.
    const own = copies.find((copy) => copy.accountId === newest.account_id);
    const known = rows.some((row) => row.account_id === best.accountId);
    if (own !== undefined && (known || own.lastAt >= best.lastAt)) return null;
  }
  return { accountId: best.accountId, engineSessionId: ranLast };
}
