/**
 * Rewinding a chat that runs on Claude Code (2026-12-02, "one chat everywhere" phase 2). Claude Code's transcript cannot be cut in place, and a plain `--resume` would bring back every
 * rewound turn, so a rewind tells the session's NEXT Claude Code turn how to continue (`engine_claude_rewinds`):
 *
 *  - EXACT: Claude Code keeps its own context up to the end of the newest kept turn it ran: the run resumes the
 *    conversation `--resume-session-at <that turn's last transcript entry> --fork-session`, a new session of its own
 *    (the old file stays as the record). Needs that entry (kept as each turn ends: `keepTurnPoint`), still in the
 *    transcript, and a binary that has the flags (`resumesAt`: 2.1.318 and later; the flags are hidden, so the version
 *    decides, not `--help`). Kept turns after that one that it did not run (this app's agent's) reach it in the handoff.
 *    A turn with no entry kept is found by its time (`entryByTime`).
 *  - SUMMARY: otherwise the conversation is let go: the next turn starts a fresh one with the summary handoff of the
 *    kept turns (./claude-handoff.ts), and its reply says so first. A fork the binary refuses (`forkRefused`) falls back the same way; one that
 *    failed for another reason (signed out, the network) stays asked for, and the next turn forks again.
 *
 * Either way the conversation left behind is retired from the transcript reader (./claude-transcripts.ts), so a
 * terminal's `claude --resume <old id>` never brings the rewound turns back into the session.
 */
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import type { Turn } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { claudeCodeInstall } from '../engines/claude-install.ts';
import { accountFolders } from '../engines/sign-in.ts';
import { carryResume, resumeRefused } from './claude-account-carry.ts';
import { conversationCopies } from './claude-conversation-copies.ts';
import { markSeenThrough } from './claude-handoff.ts';
import { writtenAt } from './claude-transcript-copies.ts';
import { retireClaudeTranscript, transcriptFileOf } from './claude-transcripts.ts';
import { asOwner, type SessionOwner } from './store.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type RewindTables = {
  engine_claude_sessions: { session_id: string; account_id: string; engine_session_id: string; updated_at: Date };
  engine_claude_turn_points: {
    session_id: string;
    turn_id: string;
    engine_session_id: string;
    entry_id: string;
    updated_at: Date;
  };
  engine_claude_rewinds: {
    session_id: string;
    engine_session_id: string | null;
    entry_id: string | null;
    created_at: Date;
  };
};

/** The first Claude Code with `--resume-session-at` and `--fork-session` (both present in 2.1.318 and 2.1.330). */
export const RESUME_AT_SINCE = '2.1.318';

/** Whether a Claude Code of `version` continues a conversation through one entry (`--resume-session-at`). */
export function resumesAt(version: string | null): boolean {
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '');
  if (parts === null) return false;
  const since = RESUME_AT_SINCE.split('.').map(Number);
  for (let at = 0; at < 3; at += 1) {
    const have = Number(parts[at + 1]);
    const need = since[at] ?? 0;
    if (have !== need) return have > need;
  }
  return true;
}

/** Whether Claude Code said it cannot fork there (never a sign-in, a limit or the network, which pass). */
export const forkRefused = (said: string | null): boolean =>
  /no message found with message\.uuid|unknown option/i.test(said ?? '') || resumeRefused(said);

/** How much of a transcript's end is read for the entry a turn ended on. */
const TAIL_BYTES = 512 * 1024;

interface EntryLine {
  readonly uuid?: unknown;
  readonly type?: unknown;
  readonly isSidechain?: unknown;
}

/** An entry of the main conversation's chain (not a subagent's, not a `cost-state` or a summary line). */
const chainEntry = (line: string): string | null => {
  try {
    const entry = JSON.parse(line) as EntryLine;
    return typeof entry.uuid === 'string' &&
      entry.isSidechain !== true &&
      (entry.type === 'user' || entry.type === 'assistant')
      ? entry.uuid
      : null;
  } catch {
    return null;
  }
};

/** The last chain entry of a transcript: where its conversation stands now. Null when none is found. */
export async function lastEntryOf(path: string): Promise<string | null> {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - TAIL_BYTES);
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    const lines = buffer.toString('utf8').split('\n');
    for (let at = lines.length - 1; at >= 0; at -= 1) {
      const entry = chainEntry(lines[at] ?? '');
      if (entry !== null) return entry;
    }
    return null;
  } finally {
    await handle.close();
  }
}

/** Whether the transcript still holds the chain entry `entry`. */
export async function holdsEntry(path: string, entry: string): Promise<boolean> {
  const lines = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
  try {
    for await (const line of lines) if (line.includes(entry) && chainEntry(line) === entry) return true;
    return false;
  } finally {
    lines.close();
  }
}

/** The last chain entry written from `from` (ms) until before `until` (null: the end), or null when none was. */
export async function lastEntryBetween(path: string, from: number, until: number | null): Promise<string | null> {
  const lines = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
  let last: string | null = null;
  try {
    for await (const line of lines) {
      const entry = chainEntry(line);
      const at = entry === null ? null : writtenAt(line);
      if (entry !== null && at !== null && at >= from && (until === null || at < until)) last = entry;
    }
    return last;
  } finally {
    lines.close();
  }
}

const configOf = (services: AppServices, orgId: string, accountId: string): string =>
  accountFolders(enginesRoot(services), orgId, accountId).config;

/** After a Claude Code turn of the session ended: the transcript entry it ended on, for a later rewind. Never throws. */
export async function keepTurnPoint(
  services: AppServices,
  owner: SessionOwner,
  turn: { readonly sessionId: string; readonly turnId: string },
  place: { readonly accountId: string; readonly engineSessionId: string },
): Promise<void> {
  try {
    if (owner.orgId === null) return;
    const file = await transcriptFileOf(configOf(services, owner.orgId, place.accountId), place.engineSessionId);
    const entry = file === null ? null : await lastEntryOf(file.path);
    if (entry === null) return;
    const row = {
      session_id: turn.sessionId,
      turn_id: turn.turnId,
      engine_session_id: place.engineSessionId.slice(0, 200),
      entry_id: entry.slice(0, 200),
      updated_at: services.now(),
    };
    await asOwner(services, owner, (db) =>
      db
        .$extendTables<RewindTables>()
        .insertInto('engine_claude_turn_points')
        .values(row)
        .onConflict((conflict) =>
          conflict.columns(['session_id', 'turn_id']).doUpdateSet({
            engine_session_id: row.engine_session_id,
            entry_id: row.entry_id,
            updated_at: row.updated_at,
          }),
        )
        .execute(),
    );
  } catch (error) {
    services.log.warn({ err: error, sessionId: turn.sessionId }, 'sessions: a Claude Code turn’s end was not kept');
  }
}

/** How the session's next Claude Code turn continues after a rewind (null: as usual). */
export type ClaudeRewind =
  { readonly kind: 'fork'; readonly engineSessionId: string; readonly entryId: string } | { readonly kind: 'fresh' };

/**
 * Whether a run already made the rewind's fork though the rewind is still asked for: a restart cut the run off before
 * its end (2026-12-26, Sample-app: a day's work after a Resend, and the next message would have forked from before
 * it). The chat's newest conversation is then another one, newer than the rewind, that holds the fork's entry.
 */
async function takenAlready(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  rewind: {
    readonly engine_session_id: string | null;
    readonly entry_id: string | null;
    readonly created_at: Date;
  },
): Promise<boolean> {
  if (rewind.engine_session_id === null || rewind.entry_id === null || owner.orgId === null) return false;
  const newest = await asOwner(services, owner, (db) =>
    db
      .$extendTables<RewindTables>()
      .selectFrom('engine_claude_sessions')
      .select(['engine_session_id', 'updated_at'])
      .where('session_id', '=', sessionId)
      .orderBy('updated_at', 'desc')
      .limit(1)
      .executeTakeFirst(),
  );
  return (
    newest !== undefined &&
    newest.engine_session_id !== rewind.engine_session_id &&
    new Date(newest.updated_at).getTime() > new Date(rewind.created_at).getTime() &&
    (await copyHolding(services, owner.orgId, newest.engine_session_id, rewind.entry_id)) !== null
  );
}

export async function pendingClaudeRewind(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<ClaudeRewind | null> {
  const row = await asOwner(services, owner, (db) =>
    db
      .$extendTables<RewindTables>()
      .selectFrom('engine_claude_rewinds')
      .select(['engine_session_id', 'entry_id', 'created_at'])
      .where('session_id', '=', sessionId)
      .executeTakeFirst(),
  );
  if (row === undefined) return null;
  if (await takenAlready(services, owner, sessionId, row)) {
    await clearClaudeRewind(services, owner, sessionId);
    return null;
  }
  return row.engine_session_id === null || row.entry_id === null
    ? { kind: 'fresh' }
    : { kind: 'fork', engineSessionId: row.engine_session_id, entryId: row.entry_id };
}

/** The next turn took the rewind (it made its conversation). */
export async function clearClaudeRewind(services: AppServices, owner: SessionOwner, sessionId: string): Promise<void> {
  await asOwner(services, owner, (db) =>
    db.$extendTables<RewindTables>().deleteFrom('engine_claude_rewinds').where('session_id', '=', sessionId).execute(),
  );
}

async function putRewind(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  fork: { readonly engineSessionId: string; readonly entryId: string } | null,
): Promise<void> {
  const row = {
    session_id: sessionId,
    engine_session_id: fork?.engineSessionId ?? null,
    entry_id: fork?.entryId ?? null,
    created_at: services.now(),
  };
  await asOwner(services, owner, (db) =>
    db
      .$extendTables<RewindTables>()
      .insertInto('engine_claude_rewinds')
      .values(row)
      .onConflict((conflict) =>
        conflict.column('session_id').doUpdateSet({
          engine_session_id: row.engine_session_id,
          entry_id: row.entry_id,
          created_at: row.created_at,
        }),
      )
      .execute(),
  );
}

/** The account whose copy of the conversation holds `entryId` (`first`'s own when it does, else the fullest), or null. */
async function copyHolding(
  services: AppServices,
  orgId: string,
  engineSessionId: string,
  entryId: string,
  first?: string,
): Promise<string | null> {
  const copies = await conversationCopies(services, orgId, engineSessionId);
  const ordered = [
    ...copies.filter((copy) => copy.accountId === first),
    ...copies.filter((copy) => copy.accountId !== first),
  ];
  for (const copy of ordered) if (await holdsEntry(copy.path, entryId).catch(() => false)) return copy.accountId;
  return null;
}

/**
 * Where the newest kept turn ended when no point of it was kept (a turn that failed before points were kept for those,
 * one read in from a terminal): the last entry written from its start until the next turn's, in the chat's conversation
 * that holds one. Null when none does (this app's agent ran it).
 */
async function entryByTime(
  services: AppServices,
  owner: SessionOwner,
  orgId: string,
  sessionId: string,
  turn: Turn,
  conversations: readonly string[],
): Promise<{ readonly engineSessionId: string; readonly entryId: string } | null> {
  const next = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_turns')
      .select('started_at')
      .where('session_id', '=', sessionId)
      .where('started_at', '>', new Date(turn.startedAt))
      .orderBy('started_at')
      .limit(1)
      .executeTakeFirst(),
  );
  const until = next === undefined ? null : new Date(next.started_at).getTime();
  for (const engineSessionId of conversations) {
    const copy = (await conversationCopies(services, orgId, engineSessionId))[0];
    if (copy === undefined) continue;
    const entryId = await lastEntryBetween(copy.path, turn.startedAt, until).catch(() => null);
    if (entryId !== null) return { engineSessionId, entryId };
  }
  return null;
}

/**
 * Before a turn on `accountId` forks a rewound conversation: that account's folder holds it through the fork's entry,
 * copied there from whichever account does when it does not. False when no copy on this server holds the entry.
 */
export async function bringForkedConversation(
  services: AppServices,
  orgId: string,
  accountId: string,
  fork: { readonly engineSessionId: string; readonly entryId: string },
  save: (engineSessionId: string) => Promise<void>,
): Promise<boolean> {
  const holder = await copyHolding(services, orgId, fork.engineSessionId, fork.entryId, accountId);
  if (holder === null || holder === accountId) return holder !== null;
  const carried = await carryResume(
    {
      others: () => Promise.resolve([{ accountId: holder, engineSessionId: fork.engineSessionId }]),
      configOf: (id) => configOf(services, orgId, id),
      save,
    },
    accountId,
  );
  return carried !== null;
}

/**
 * A rewind of the session to `kept` (its turns that stay, oldest first): how its Claude Code conversation continues
 * (see the header). `exact`: Claude Code keeps its own context through the kept turns; `summary`: a fresh
 * conversation with the handoff; null: the session has no Claude Code conversation.
 */
export async function rewindClaudeConversation(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  kept: readonly Turn[],
): Promise<'exact' | 'summary' | null> {
  const rows = await asOwner(services, owner, (db) =>
    db
      .$extendTables<RewindTables>()
      .selectFrom('engine_claude_sessions')
      .select(['account_id', 'engine_session_id'])
      .where('session_id', '=', sessionId)
      .orderBy('updated_at', 'desc')
      .execute(),
  );
  const newest = rows[0];
  const orgId = owner.orgId;
  if (orgId === null) return null;
  for (const row of rows)
    await retireClaudeTranscript(
      services,
      owner,
      { accountId: row.account_id, configDir: configOf(services, orgId, row.account_id) },
      row.engine_session_id,
    ).catch((error: unknown) => {
      services.log.warn({ err: error, sessionId }, 'sessions: a rewound Claude Code transcript was not retired');
    });
  const points = await asOwner(services, owner, (db) =>
    db
      .$extendTables<RewindTables>()
      .selectFrom('engine_claude_turn_points')
      .select(['turn_id', 'engine_session_id', 'entry_id'])
      .where('session_id', '=', sessionId)
      .orderBy('updated_at', 'desc')
      .execute(),
  );
  if (newest === undefined && points.length === 0) return null;
  // The newest kept turn Claude Code ran, in whichever of its conversations (a version switched back to ran in an
  // older one, ./versions.ts), found under any account, one removed since too (./claude-conversation-copies.ts): the
  // next turn brings it to the account it runs on (`bringForkedConversation`).
  const entries = new Map(points.map((point) => [point.turn_id, point]));
  if (resumesAt((await claudeCodeInstall(services)).version)) {
    const conversations = [
      ...new Set([...points.map((point) => point.engine_session_id), ...rows.map((row) => row.engine_session_id)]),
    ];
    // Newest kept turn first; one whose entry no copy holds any more gives way to the one before it.
    for (const turn of [...kept].reverse()) {
      const point = entries.get(turn.id);
      let fork: { readonly engineSessionId: string; readonly entryId: string } | null = null;
      if (point !== undefined) {
        if ((await copyHolding(services, orgId, point.engine_session_id, point.entry_id)) !== null)
          fork = { engineSessionId: point.engine_session_id, entryId: point.entry_id };
      } else if (turn === kept.at(-1)) fork = await entryByTime(services, owner, orgId, sessionId, turn, conversations);
      if (fork === null) continue;
      await putRewind(services, owner, sessionId, fork);
      // Claude Code has seen the session through that turn: what this app's agent did after it is handed to it.
      await markSeenThrough(services, owner, sessionId, turn.id);
      return 'exact';
    }
  }
  // A fresh conversation: no resume row is left, so the next turn starts one with the handoff of every kept turn.
  await asOwner(services, owner, (db) =>
    db.$extendTables<RewindTables>().deleteFrom('engine_claude_sessions').where('session_id', '=', sessionId).execute(),
  );
  if (kept.length === 0) {
    await clearClaudeRewind(services, owner, sessionId);
    return 'exact';
  }
  await putRewind(services, owner, sessionId, null);
  return 'summary';
}
