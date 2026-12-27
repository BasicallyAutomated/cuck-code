/**
 * A chat's Claude Code conversations, and continuing an earlier one (2026-12-12, Coursework Main: every
 * "continue" said the chat was rewound and started a fresh conversation from a summary, while its real conversation,
 * in the middle of a plan, was intact on disk).
 *
 * A chat on Claude Code runs in one Claude Code conversation at a time; a rewind, an account change or a failed carry
 * can leave it in a fresh one with a summary. The conversations it has run in are known from its turn points
 * (./claude-rewind.ts › keepTurnPoint) and its resume rows (./on-claude-code.ts › saveResumeId). `listed` names each:
 * when it last ran, how many turns, whether its transcript is on this server (under which of the chat's accounts),
 * and which one the next turn continues. `continueConversation` makes the chosen one the next turn's: its account's
 * resume row points at it and any pending rewind is dropped, so the next turn resumes it at its end, whole.
 */
import type { CodeSessionClaudeConversation } from '../../../src/api/contract/index.ts';
import { conflict, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { accountFolders } from '../engines/sign-in.ts';
import { asOwner, type SessionOwner } from './store.ts';
import { clearClaudeRewind, pendingClaudeRewind } from './claude-rewind.ts';
import { newestFirst, transcriptCopies, type TranscriptCopy } from './claude-transcript-copies.ts';
import { carryResume } from './claude-account-carry.ts';
import { conversationCopies } from './claude-conversation-copies.ts';
import { saveResumeId } from './on-claude-code.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type ConversationTables = {
  ai_accounts: { id: string };
  engine_claude_sessions: { session_id: string; account_id: string; engine_session_id: string; updated_at: Date };
  engine_claude_turn_points: { session_id: string; engine_session_id: string; updated_at: Date };
  engine_claude_transcripts: {
    session_id: string | null;
    account_id: string | null;
    engine_session_id: string;
    updated_at: Date;
  };
};

interface Found extends CodeSessionClaudeConversation {
  /** The account whose folder holds its transcript (null: none). */
  readonly accountId: string | null;
  /** That account is none of the chat's any more (removed): continuing it copies it to this one (null: no need). */
  readonly carryTo: string | null;
}

const at = (value: Date | string): string => (value instanceof Date ? value : new Date(value)).toISOString();

/** The chat's Claude Code conversations, newest first, with which the next turn continues. */
export async function claudeConversationsOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  pickedAccount: string | null,
): Promise<readonly Found[]> {
  const { rows, points, read, picked } = await asOwner(services, owner, async (db) => {
    const tables = db.$extendTables<ConversationTables>();
    return {
      rows: await tables
        .selectFrom('engine_claude_sessions')
        .select(['account_id', 'engine_session_id', 'updated_at'])
        .where('session_id', '=', sessionId)
        .orderBy('updated_at', 'desc')
        .execute(),
      points: await tables
        .selectFrom('engine_claude_turn_points')
        .select(['engine_session_id', 'updated_at'])
        .where('session_id', '=', sessionId)
        .execute(),
      // The ones the transcript reader took into the chat (2026-12-15, Sample-app: a chat taken in from a terminal
      // ran its conversation there, so it has no turn point or resume row here).
      read: await tables
        .selectFrom('engine_claude_transcripts')
        .select(['account_id', 'engine_session_id', 'updated_at'])
        .where('session_id', '=', sessionId)
        .execute(),
      // The chat's pick may name an account removed since: no resume row can.
      picked:
        pickedAccount === null
          ? undefined
          : await tables.selectFrom('ai_accounts').select('id').where('id', '=', pickedAccount).executeTakeFirst(),
    };
  });
  const byId = new Map<string, { last: string; turns: number }>();
  for (const point of points) {
    const known = byId.get(point.engine_session_id);
    const when = at(point.updated_at);
    byId.set(point.engine_session_id, {
      last: known === undefined || when > known.last ? when : known.last,
      turns: (known?.turns ?? 0) + 1,
    });
  }
  for (const row of [...rows, ...read]) {
    const when = at(row.updated_at);
    const known = byId.get(row.engine_session_id);
    if (known === undefined) byId.set(row.engine_session_id, { last: when, turns: 0 });
  }
  const accounts = [
    ...new Set([
      ...(picked === undefined ? [] : [picked.id]),
      ...rows.map((row) => row.account_id),
      ...read.flatMap((row) => (row.account_id === null ? [] : [row.account_id])),
    ]),
  ];
  const orgId = owner.orgId;
  const current =
    (await pendingClaudeRewind(services, owner, sessionId)) === null ? rows[0]?.engine_session_id : undefined;
  const found: Found[] = [];
  for (const [engineSessionId, { last, turns }] of byId) {
    // The newest copy (2026-12-13, Chat One: an account switched to held a copy from weeks before, the
    // account it ran on since holds the rest): a carry copies it to the account the chat runs on next.
    let accountId: string | null = null;
    let best: TranscriptCopy | null = null;
    if (orgId !== null)
      for (const account of accounts) {
        const [copy] = await transcriptCopies(
          accountFolders(enginesRoot(services), orgId, account).config,
          engineSessionId,
        );
        if (copy !== undefined && (best === null || newestFirst(copy, best) < 0)) {
          accountId = account;
          best = copy;
        }
      }
    // Only an account removed since holds it (./claude-conversation-copies.ts): it goes to one the chat has.
    let carryTo: string | null = null;
    if (orgId !== null && accountId === null && accounts[0] !== undefined) {
      accountId = (await conversationCopies(services, orgId, engineSessionId))[0]?.accountId ?? null;
      carryTo = accountId === null ? null : accounts[0];
    }
    found.push({
      engineSessionId,
      lastAt: last,
      turns,
      current: engineSessionId === current,
      available: accountId !== null,
      accountId,
      carryTo,
    });
  }
  return found.sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
}

/** Makes `engineSessionId` the conversation the chat's next Claude Code turn continues, at its end. */
export async function continueConversation(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  pickedAccount: string | null,
  engineSessionId: string,
  running: boolean,
): Promise<void> {
  if (running) throw conflict('This chat is answering: stop it first, then pick the conversation to continue.');
  const listed = await claudeConversationsOf(services, owner, sessionId, pickedAccount);
  const chosen = listed.find((each) => each.engineSessionId === engineSessionId);
  if (chosen === undefined) throw notFound('That Claude Code conversation of this chat');
  if (chosen.accountId === null)
    throw conflict('That Claude Code conversation is not on this server any more, so it cannot be continued.');
  const { accountId, carryTo } = chosen;
  if (carryTo === null) await saveResumeId(services, owner, sessionId, accountId, engineSessionId);
  else {
    const orgId = owner.orgId ?? '';
    const carried = await carryResume(
      {
        others: () => Promise.resolve([{ accountId, engineSessionId }]),
        configOf: (id) => accountFolders(enginesRoot(services), orgId, id).config,
        save: (id) => saveResumeId(services, owner, sessionId, carryTo, id),
      },
      carryTo,
    );
    if (carried === null) throw conflict('That Claude Code conversation could not be copied to this chat’s account.');
  }
  await clearClaudeRewind(services, owner, sessionId);
}
