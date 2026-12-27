/**
 * What a Claude Code turn is told about the session's turns it has not seen (2026-11-24, switching a session
 * between this app's agent and Claude Code). Claude Code resumes only its OWN session (./on-claude-code.ts `--resume`), so what
 * this app's agent did in between (or before the first Claude Code turn) never reached it.
 *
 * The first prompt of such a turn gets one more section of the preamble (./claude-turn.ts): a summary of the older
 * unseen turns (the runtime's compaction summariser, its fast tier: `SUMMARY_SYSTEM`), the newest ones verbatim and
 * the files they touched, all inside `MAX_HANDOFF_CHARS` (about 4k tokens). A summary is made once per range of turns
 * (kept in `engine_claude_handoff`); a summariser that fails leaves the verbatim tail and one line saying so. The
 * per-session setting `claude_carry` (default on) switches all of it off.
 */
import type { AgentSession, ContextSection, ModelPort, Turn } from '@cuckcode/agent-runtime';
import { fileSectionText, fileTouches, SUMMARY_SYSTEM, summaryRequestText } from '@cuckcode/agent-runtime';
import { brand } from '../../../brand/brand.config.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { hostingOf } from './hosting.ts';
import { asOwner, pgSessionStore, type SessionOwner } from './store.ts';

/** The most of the handoff section, summary, tail and files together. */
export const MAX_HANDOFF_CHARS = 16_000;
const TAIL_CHARS = 8_000;
const SUMMARY_CHARS = 6_000;
const FILES_CHARS = 1_500;
/** One turn rendered into the tail or the summariser's request is cut here. */
const TURN_CHARS = 2_500;
/** The summariser is asked about at most this much text (the oldest turns drop first). */
const REQUEST_CHARS = 120_000;
/** How many turns a handoff reads back (more than any session's recent run). */
const LOOKBACK_TURNS = 200;

export interface HandoffPorts {
  /** The session's finished turns before this one, oldest first. */
  readonly turns: readonly Turn[];
  /** The newest turn Claude Code has seen (null: none known). */
  readonly seenThrough: string | null;
  /** A fresh Claude Code session (no `--resume`): it has seen none of them. */
  readonly fresh: boolean;
  readonly cached: (key: string) => Promise<string | null>;
  readonly keep: (key: string, summary: string) => Promise<void>;
  /** Summarises `request` (a fast-tier call, no tools); null when it cannot. */
  readonly summarise: (request: string, signal: AbortSignal) => Promise<string | null>;
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** A long turn keeps its start and its end (the answer is at the end), the middle cut. */
const clipMiddle = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const head = Math.floor((max - 20) * 0.4);
  return `${text.slice(0, head)}\n[…cut…]\n${text.slice(text.length - (max - 20 - head))}`;
};

/** The turns Claude Code has not seen: all of them on a fresh session, else those after the last one it saw. */
export function unseenTurns(turns: readonly Turn[], seenThrough: string | null, fresh: boolean): readonly Turn[] {
  if (fresh) return turns;
  if (seenThrough === null) return [];
  const at = turns.findIndex((turn) => turn.id === seenThrough);
  return at < 0 ? [] : turns.slice(at + 1);
}

/** The newest turns that fit `TAIL_CHARS`, each as plain text (the newest always, cut when it alone is too long). */
function tailOf(unseen: readonly Turn[]): { readonly kept: readonly Turn[]; readonly text: string } {
  const lines: string[] = [];
  let used = 0;
  let from = unseen.length;
  for (let index = unseen.length - 1; index >= 0; index--) {
    const turn = unseen[index];
    if (turn === undefined) break;
    const text = clipMiddle(summaryRequestText(null, [turn]).trim(), TURN_CHARS);
    if (from < unseen.length && used + text.length > TAIL_CHARS) break;
    lines.unshift(text);
    used += text.length;
    from = index;
  }
  return { kept: unseen.slice(from), text: lines.join('\n\n') };
}

/** The handoff section for a turn about to run on Claude Code, or null when it has seen everything. */
export async function handoffSection(ports: HandoffPorts, signal: AbortSignal): Promise<ContextSection | null> {
  const unseen = unseenTurns(ports.turns, ports.seenThrough, ports.fresh);
  if (unseen.length === 0) return null;
  const tail = tailOf(unseen);
  const older = unseen.slice(0, unseen.length - tail.kept.length);
  let summary: string | null = null;
  let failed = false;
  const first = older[0];
  const last = older.at(-1);
  if (first !== undefined && last !== undefined) {
    const key = `${first.id}..${last.id}`;
    summary = await ports.cached(key);
    if (summary === null) {
      let request = '';
      for (const turn of [...older].reverse()) {
        const text = `${clipMiddle(summaryRequestText(null, [turn]).trim(), TURN_CHARS)}\n\n`;
        if (request.length + text.length > REQUEST_CHARS) break;
        request = text + request;
      }
      summary = await ports.summarise(request, signal).catch(() => null);
      if (summary === null) failed = true;
      else {
        summary = clip(summary.trim(), SUMMARY_CHARS);
        await ports.keep(key, summary).catch(() => undefined);
      }
    }
  }
  const files = fileSectionText(fileTouches(unseen));
  const lines: string[] = [];
  if (summary !== null) lines.push(summary, '');
  if (failed)
    lines.push('(A summary of the earlier turns could not be made: only the most recent ones are shown.)', '');
  lines.push(
    tail.kept.length < unseen.length || summary !== null || failed ? 'The most recent turns, verbatim:' : 'The turns:',
    tail.text,
  );
  if (files !== null) lines.push('', clip(files, FILES_CHARS));
  return {
    kind: 'handoff',
    label: `Earlier in this session (run by ${brand.app.name}'s own agent)`,
    text: clip(lines.join('\n'), MAX_HANDOFF_CHARS),
  };
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type HandoffTables = {
  engine_claude_handoff: {
    session_id: string;
    kind: 'seen' | 'summary';
    key: string;
    value: string;
    updated_at: Date;
  };
};

/** The summariser: the runtime's compaction prompt on the fast tier, over the session's own model port. */
export function summariserOver(
  model: ModelPort,
  session: AgentSession,
): (request: string, signal: AbortSignal) => Promise<string | null> {
  return async (request, signal) => {
    let text = '';
    let ended = false;
    for await (const event of model.stream({
      ledger: session.ledger,
      tier: { tier: 'fast', reason: 'handoff summary' },
      modelId: null,
      system: SUMMARY_SYSTEM,
      messages: [{ role: 'user', content: [{ type: 'text', text: request }] }],
      tools: [],
      signal,
    })) {
      if (event.type === 'text.delta') text += event.text;
      if (event.type === 'done') ended = event.stopReason === 'end_turn' || event.stopReason === 'max_tokens';
    }
    return ended && text.trim() !== '' ? text.trim() : null;
  };
}

/** Whether the session carries its conversation into Claude Code (the setting, on by default). */
export async function carriesConversation(services: AppServices, owner: SessionOwner, sessionId: string) {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select('claude_carry').where('id', '=', sessionId).executeTakeFirst(),
  );
  return row?.claude_carry !== 0;
}

/** Ultracode on the session's Claude Code runs (the per-session switch, migration 0015; default off). */
export async function ultracodeOf(services: AppServices, owner: SessionOwner, sessionId: string): Promise<boolean> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select('claude_ultracode').where('id', '=', sessionId).executeTakeFirst(),
  );
  return row?.claude_ultracode === 1;
}

/** The handoff for this session's next Claude Code turn (null: the setting is off, or nothing is unseen). Never throws. */
export async function claudeHandoffFor(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  options: {
    readonly fresh: boolean;
    readonly signal: AbortSignal;
    /**
     * Whose seen mark the handoff reads (`markSeenThrough`'s `engine`): '' Claude Code's (the default), else a registered
     * harness's id, since each harness has seen only its own turns.
     */
    readonly engine?: string;
  },
): Promise<ContextSection | null> {
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  try {
    if (!(await carriesConversation(services, owner, session.id))) return null;
    const rows = await asOwner(services, owner, (db) =>
      db
        .$extendTables<HandoffTables>()
        .selectFrom('engine_claude_handoff')
        .select(['kind', 'key', 'value'])
        .where('session_id', '=', session.id)
        .execute(),
    );
    const turns = await pgSessionStore({ services, owner, newId: () => '' }).listTurns(session.id, {
      limit: LOOKBACK_TURNS,
    });
    return await handoffSection(
      {
        turns,
        seenThrough: rows.find((row) => row.kind === 'seen' && row.key === (options.engine ?? ''))?.value ?? null,
        fresh: options.fresh,
        cached: (key) => Promise.resolve(rows.find((row) => row.kind === 'summary' && row.key === key)?.value ?? null),
        keep: (key, value) => putHandoff(services, owner, session.id, 'summary', key, value),
        summarise: summariserOver(hostingOf(services).model(principal), session),
      },
      AbortSignal.any([options.signal, AbortSignal.timeout(60_000)]),
    );
  } catch (error) {
    services.log.warn({ err: error, sessionId: session.id }, 'sessions: the handoff into Claude Code was not made');
    return null;
  }
}

async function putHandoff(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  kind: 'seen' | 'summary',
  key: string,
  value: string,
): Promise<void> {
  const row = { session_id: sessionId, kind, key, value, updated_at: services.now() };
  await asOwner(services, owner, (db) =>
    db
      .$extendTables<HandoffTables>()
      .insertInto('engine_claude_handoff')
      .values(row)
      .onConflict((conflict) =>
        conflict.columns(['session_id', 'kind', 'key']).doUpdateSet({ value, updated_at: row.updated_at }),
      )
      .execute(),
  );
}

/** Claude Code (or `engine`, a registered harness) has seen the session through `turnId` (its own turn just ended). */
export const markSeenThrough = (
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  turnId: string,
  engine = '',
) => putHandoff(services, owner, sessionId, 'seen', engine, turnId);
