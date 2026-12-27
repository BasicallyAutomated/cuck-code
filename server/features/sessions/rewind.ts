/**
 * Rewind and the visible starting context of a server session (A2.16, A2.31).
 *
 *  - REWIND goes back to before a turn, asked as Claude Code's `/rewind` asks (2026-12-02): the conversation,
 *    the files, or both (`CodeRewindRestore`).
 *     - THE CONVERSATION: that turn and every later one leave it, on every harness, with no checkpoint needed. Their
 *       rows are marked `rewound_at` and the history the next turn is built from (`listTurns`) leaves them out; the
 *       runtime journal gets a `rewind` record, so a compaction that summarised a rewound turn no longer stands. Claude
 *       Code continues a fork of its own conversation kept through the newest kept turn, or a fresh one with the summary
 *       handoff (./claude-rewind.ts); Codex and OpenCode start a fresh conversation with that handoff (their
 *       conversations are let go: ./harness-sessions.ts).
 *     - THE FILES: the checkpoint the turn took before it changed anything (its `checkpoint` card, ./cards.ts) restores
 *       them through the session's `CheckpointPort` (the hidden refs of A2.20, so any later host finds it). Refused for
 *       a turn with no checkpoint (Claude Code's turns and projectless chats take none).
 *    Refused while a turn runs and while the session is open in its terminal.
 *    Nothing is deleted: the turns one rewind takes out share a `left_by`, and a new turn in their place makes them
 *    another version of it (./versions.ts). EDIT, RESEND and REGENERATE are a rewind and a send (the page's
 *    `resendFrom`), so each leaves the version it replaced among the message's `versions`.
 *  - The STARTING CONTEXT is the runtime's own `startingContext`: the same build the next turn's system prompt comes
 *    from, so the list cannot drift from what is sent.
 */
import { randomUUID } from 'node:crypto';
import type { Turn } from '@cuckcode/agent-runtime';
import type {
  CodeRewindContinuation,
  CodeRewindRestore,
  CodeStartingContext,
  RewindCodeSessionResult,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { localEngineOf } from '../engine/local.ts';
import { recordUndoneSince } from '../evaluations/stats.ts';
import { savedCards } from './cards.ts';
import { rewindClaudeConversation } from './claude-rewind.ts';
import { forgetHarnessConversations } from './harness-sessions.ts';
import { toolHostKindOf } from './client-host.ts';
import { hostingOf, lazyToolHost } from './hosting.ts';
import { liveTurnsOf } from './live.ts';
import { restoreTo } from './restore.ts';
import { ownerOf, runtimeFor, sessionFor } from './service.ts';
import { asOwner, pgSessionStore, ROOT_TURN, type SessionOwner } from './store.ts';
import { isInTerminal } from './terminal/registry.ts';

/** The turn a message belongs to: a reply's id is its turn's; the person's words are `<turn>:in`. */
export const turnIdOf = (messageId: string): string => (messageId.endsWith(':in') ? messageId.slice(0, -3) : messageId);

/**
 * The turn of a message id as the page holds it: the transcript's ids (`<turn>`, `<turn>:in`), or a reply streamed in
 * this page, whose id is its reply key (the `assistantClientMessageId`): its `turn.started` event names the turn.
 */
export async function resolveTurnId(
  services: AppServices,
  owner: ReturnType<typeof ownerOf>,
  sessionId: string,
  messageId: string,
): Promise<string> {
  const row = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_turn_events')
      .select('event')
      .where('session_id', '=', sessionId)
      .where('run_key', '=', messageId)
      .where('event', 'like', '{"type":"turn.started"%')
      .executeTakeFirst(),
  );
  if (row === undefined) return turnIdOf(messageId);
  const started = JSON.parse(row.event) as { readonly turnId?: unknown };
  return typeof started.turnId === 'string' ? started.turnId : turnIdOf(messageId);
}

export async function rewindSession(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  messageId: string,
  asked?: CodeRewindRestore,
): Promise<RewindCodeSessionResult> {
  const session = await sessionFor(services, principal, sessionId);
  if (liveTurnsOf(services).running(sessionId) !== null)
    throw conflict('This session is answering: stop it before you rewind.');
  // Its terminal writes the conversation as it goes: a rewind here would be undone by its next line.
  if (isInTerminal(services, sessionId))
    throw conflict('This session is open in its terminal: end the terminal session before you rewind.');
  const owner = ownerOf(principal);
  const turns = await pgSessionStore({ services, owner, newId: randomUUID }).listTurns(sessionId, { limit: 1000 });
  const turnId = await resolveTurnId(services, owner, sessionId, messageId);
  const at = turns.findIndex((turn) => turn.id === turnId);
  if (at < 0) throw notFound('The message');
  // The turn's rewind point: the checkpoint it took before its first step (a drain's `:drain` one is mid-turn).
  const checkpoint = ((await savedCards(services, owner, sessionId)).get(turnId) ?? [])
    .map(
      (part) => part as unknown as { readonly type: string; readonly checkpointId?: string; readonly label?: string },
    )
    .find(
      (part) =>
        part.type === 'checkpoint' && part.checkpointId !== undefined && part.label?.endsWith(':drain') !== true,
    );
  const restore = asked ?? (checkpoint === undefined ? 'conversation' : 'conversation_and_files');
  let restored: { readonly restored: readonly string[]; readonly deleted: readonly string[] } = {
    restored: [],
    deleted: [],
  };
  if (restore !== 'conversation') {
    if (checkpoint === undefined)
      throw validation(
        'This turn has no checkpoint, so its files cannot be put back. You can still rewind the conversation.',
      );
    const hosting = hostingOf(services);
    const host = lazyToolHost(() => hosting.toolHost(principal, session.projectId, sessionId), sessionId);
    // The person asked for the rewind (their action, not the agent's): the host's own prompt is not needed.
    await host.setMode('acceptEdits');
    try {
      restored = await restoreTo(host.checkpoints, sessionId, checkpoint.checkpointId ?? '');
    } finally {
      await host.close();
    }
  }
  const files = { restored: [...restored.restored], deleted: [...restored.deleted] };
  if (restore === 'files') return { ...files, droppedMessageIds: [], restore, continues: null };
  const dropped = turns.slice(at);
  await takeOut(services, owner, sessionId, turns, at);
  const continues = await rewindConversation(services, owner, sessionId, { fromTurnId: turnId }, turns.slice(0, at));
  await recordUndone(services, principal, sessionId, dropped[0]);
  return {
    ...files,
    droppedMessageIds: dropped.flatMap((turn) => [`${turn.id}:in`, turn.id]),
    restore,
    continues,
  };
}

/**
 * Takes the conversation's turns from `at` on out of it (`turns`: the conversation as it stands, oldest first): marked
 * `rewound_at`, all by one `left_by` (they are the following conversation of the version at `at`: a switch back to it
 * brings them back together, ./versions.ts). A turn saved before its place was kept (before migration 0032) gets it
 * now: the turn before it.
 */
export async function takeOut(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  turns: readonly Turn[],
  at: number,
): Promise<void> {
  const dropped = turns.slice(at);
  if (dropped.length === 0) return;
  const ids = dropped.map((turn) => turn.id);
  await asOwner(services, owner, async (db) => {
    await db
      .updateTable('agent_turns')
      .set({ rewound_at: services.now(), left_by: randomUUID() })
      .where('session_id', '=', sessionId)
      .where('id', 'in', ids)
      .execute();
    const unplaced = await db
      .selectFrom('agent_turns')
      .select('id')
      .where('session_id', '=', sessionId)
      .where('id', 'in', ids)
      .where('parent_turn_id', 'is', null)
      .execute();
    for (const { id } of unplaced) {
      const index = turns.findIndex((turn) => turn.id === id);
      await db
        .updateTable('agent_turns')
        .set({ parent_turn_id: turns[index - 1]?.id ?? ROOT_TURN })
        .where('session_id', '=', sessionId)
        .where('id', '=', id)
        .execute();
    }
  });
}

/**
 * Where else the conversation lives, told that it changed (`kept`: the turns it holds now, oldest first): the runtime
 * journal (a rewind from `fromTurnId`, so its compaction over a rewound turn falls; the turns a version switch brought
 * back, `restored`), Claude Code's own conversation and the registered harnesses'. Says how the session goes on, by the
 * harness it runs on now.
 */
export async function rewindConversation(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  change: { readonly fromTurnId: string | null; readonly restored?: readonly string[] },
  kept: readonly Turn[],
): Promise<CodeRewindContinuation> {
  const journal = localEngineOf(services)?.journalFor(sessionId) ?? null;
  const at = services.now().getTime();
  if (change.fromTurnId !== null)
    await journal?.append({ kind: 'rewind', sessionId, fromTurnId: change.fromTurnId }, at);
  const restored = change.restored ?? [];
  if (restored.length > 0) await journal?.append({ kind: 'restore', sessionId, turnIds: [...restored] }, at);
  const claude = await rewindClaudeConversation(services, owner, sessionId, kept);
  await forgetHarnessConversations(services, owner, sessionId);
  const runsOn = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select(['claude_code', 'harness']).where('id', '=', sessionId).executeTakeFirst(),
  );
  if (runsOn?.harness !== null && runsOn?.harness !== undefined) return kept.length > 0 ? 'summary' : 'exact';
  if (runsOn?.claude_code === 1) return claude ?? 'exact';
  return 'exact';
}

/** A4b.10: the subagents' work in the rewound turns was undone by a person: the learned rates must see it. */
async function recordUndone(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  first: { readonly startedAt: number } | undefined,
): Promise<void> {
  const org = principal.org;
  if (first === undefined || org === null || !moduleRuns(services, 'evaluations')) return;
  try {
    await withTenant(services.db, { userId: principal.userId, orgId: org.id }, (db) =>
      recordUndoneSince(db, { orgId: org.id, sessionId, since: new Date(first.startedAt), at: services.now() }),
    );
  } catch (error) {
    services.log.warn({ err: error }, 'routing: could not record the undo of subagent work');
  }
}

export async function startingContextOf(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  signal: AbortSignal,
): Promise<CodeStartingContext> {
  const session = await sessionFor(services, principal, sessionId);
  const hosting = hostingOf(services);
  // The tool host the turn would have, opened only if building the context asks it something (none for a
  // client-hosted session: its files are on the person's machine).
  const host = lazyToolHost(() => hosting.toolHost(principal, session.projectId, sessionId), sessionId);
  const clientHosted = (await toolHostKindOf(services, ownerOf(principal), sessionId)) === 'client';
  try {
    // The same instruction files as the turn's (A2.17), with no model or effort picked.
    const extras = { projectId: session.projectId, choice: {} };
    const context = await runtimeFor(services, principal, clientHosted ? null : host, { extras }).startingContext(
      sessionId,
      signal,
    );
    return {
      items: context.items.map((item) => ({ ...item })),
      totalTokens: context.totalTokens,
      family: context.family,
    };
  } finally {
    await host.close();
  }
}
