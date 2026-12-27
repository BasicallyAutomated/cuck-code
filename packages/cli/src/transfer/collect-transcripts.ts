/**
 * The bundle's transcripts: the newest K sessions (`<project>/<session>.jsonl`), the last M turns of each, text and
 * tool names only (no tool inputs or results, no images, no thinking). A transcript is read from its end in chunks
 * (read.ts › linesBackward), never loaded whole. A turn is one user message with text, or one assistant message
 * (Claude Code writes an assistant message as several lines sharing `message.id`; they are one turn). A user message
 * that holds only tool results is not a turn, nor is a meta line.
 *
 * Plans: a session names a plan only through a Write / Edit / MultiEdit / Read call on a file in a Claude plans
 * folder (`file_path`), or the text of an ExitPlanMode call (a plan path inside it). Nothing else counts (not a chat
 * line, a note or a tool result), so the exporter never reads a plan no chat worked on.
 */
import path from 'node:path';
import {
  CLAUDE_TRANSFER_PATHS as P,
  findPlanReferences,
  type ClaudeTranscript,
  type ClaudeTranscriptTurn,
  type ClaudeTransferSourceKind,
} from '../../../../src/api/contract/index.ts';
import type { BundleDraft } from './draft.ts';
import type { PlanCall } from './plan-replay.ts';
import { entries, fileFacts, jsonLine, linesBackward, stringOf, timestampOf } from './read.ts';

const SESSION_FILE = /^([A-Za-z0-9._-]+)\.jsonl$/;
/** Sessions looked at past K (their last time decides the order; the file time only picks which to look at). */
const EXTRA_CANDIDATES = 5;

interface Turn {
  role: 'user' | 'assistant';
  at: string | null;
  texts: string[];
  tools: string[];
  messageId: string | null;
}

function blocksOf(content: unknown): { readonly texts: string[]; readonly tools: string[] } {
  if (typeof content === 'string') return { texts: content.trim() === '' ? [] : [content], tools: [] };
  const texts: string[] = [];
  const tools: string[] = [];
  for (const block of Array.isArray(content) ? (content as unknown[]) : []) {
    const item = typeof block === 'object' && block !== null ? (block as Readonly<Record<string, unknown>>) : {};
    if (item['type'] === 'text' && typeof item['text'] === 'string') texts.push(item['text']);
    else if (item['type'] === 'tool_use' && typeof item['name'] === 'string') tools.push(item['name']);
    // tool_result, image, thinking: never packed.
  }
  return { texts, tools };
}

const PLAN_FILE_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'Read']);

/** One tool call on a plan: where it points and, for a Write, Edit, MultiEdit or ExitPlanMode, what it did. */
interface PlanTouch {
  readonly ref: string;
  /** Oldest first (a MultiEdit holds several). Empty for a Read, or a call whose input is not what was expected. */
  readonly calls: readonly PlanCall[];
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>) : {};

function editOf(input: Readonly<Record<string, unknown>>): PlanCall | null {
  const oldText = text(input['old_string']);
  const newText = text(input['new_string']);
  return oldText === null || newText === null
    ? null
    : { kind: 'edit', oldText, newText, all: input['replace_all'] === true };
}

/**
 * The plans an assistant line's tool calls name: a file tool's `file_path`, or the plan text of ExitPlanMode (every
 * plan path inside it, and the text itself as `exit`).
 */
function planCalls(event: Readonly<Record<string, unknown>>, claudeHome: string): readonly PlanTouch[] {
  const content = record(event['message'])['content'];
  const found: PlanTouch[] = [];
  for (const block of Array.isArray(content) ? (content as unknown[]) : []) {
    const item = record(block);
    const name = text(item['name']);
    if (item['type'] !== 'tool_use' || name === null) continue;
    const input = record(item['input']);
    const file = text(input['file_path']);
    if (PLAN_FILE_TOOLS.has(name) && file !== null) {
      const calls: PlanCall[] = [];
      if (name === 'Write') {
        const body = text(input['content']);
        if (body !== null) calls.push({ kind: 'write', content: body });
      } else if (name === 'Edit') {
        const edit = editOf(input);
        if (edit !== null) calls.push(edit);
      } else if (name === 'MultiEdit' && Array.isArray(input['edits'])) {
        for (const one of input['edits'] as unknown[]) {
          const edit = editOf(record(one));
          if (edit !== null) calls.push(edit);
        }
      }
      for (const ref of findPlanReferences(file, claudeHome)) found.push({ ref, calls });
    } else if (name === 'ExitPlanMode' && text(input['plan']) !== null) {
      const plan = text(input['plan']) ?? '';
      for (const ref of findPlanReferences(plan, claudeHome))
        found.push({ ref, calls: [{ kind: 'exit', text: plan }] });
    }
  }
  return found;
}

/** The newest ExitPlanMode plan text of an assistant line, if it has one (the base for a plan no Write built). */
function exitText(event: Readonly<Record<string, unknown>>): string | null {
  const content = record(event['message'])['content'];
  for (const block of Array.isArray(content) ? (content as unknown[]).toReversed() : []) {
    const item = record(block);
    if (item['type'] === 'tool_use' && item['name'] === 'ExitPlanMode') return text(record(item['input'])['plan']);
  }
  return null;
}

interface SessionRead {
  readonly sessionId: string;
  readonly startedAt: string | null;
  readonly lastAt: string | null;
  readonly totalTurns: number;
  /** The newest turns, newest first. */
  readonly newest: readonly Turn[];
  /** The plan paths the session names anywhere. */
  readonly plans: ReadonlySet<string>;
  /** Per plan name: the session's calls on it, oldest first (a plan's earlier calls are dropped once a Write is seen). */
  readonly planCalls: ReadonlyMap<string, readonly PlanCall[]>;
  /** The session's newest ExitPlanMode plan text. */
  readonly lastExit: string | null;
}

/** One backward pass over a session: its times, its turn count, its last `keep` turns and the plan paths it names. */
async function readSession(
  absolute: string,
  sessionId: string,
  keep: number,
  claudeHome: string,
): Promise<SessionRead> {
  const newest: Turn[] = [];
  const plans = new Set<string>();
  // Newest first, by line; once a group holds a Write, older calls on that plan cannot matter.
  const groups = new Map<string, (readonly PlanCall[])[]>();
  const wrote = new Set<string>();
  let lastExit: string | null = null;
  let total = 0;
  // A holder, not a `let`: the flush below changes it, which narrowing of a local would not see.
  const held: { pending: Turn | null } = { pending: null };
  let firstAt: string | null = null;
  let lastAt: string | null = null;
  const flush = (): void => {
    if (held.pending === null) return;
    total += 1;
    if (newest.length < keep) newest.push(held.pending);
    held.pending = null;
  };
  for await (const line of linesBackward(absolute)) {
    const event = jsonLine(line);
    if (event === null) continue;
    if (event['type'] === 'assistant') {
      lastExit ??= exitText(event);
      if (line.includes('/plans/'))
        for (const touch of planCalls(event, claudeHome)) {
          plans.add(touch.ref);
          const name = path.posix.basename(touch.ref);
          if (wrote.has(name) || touch.calls.length === 0) continue;
          groups.set(name, [...(groups.get(name) ?? []), touch.calls]);
          if (touch.calls.some((call) => call.kind === 'write')) wrote.add(name);
        }
    }
    const at = timestampOf(event['timestamp']);
    if (at !== null) {
      lastAt ??= at;
      firstAt = at;
    }
    const type = event['type'];
    if ((type !== 'user' && type !== 'assistant') || event['isMeta'] === true) continue;
    const message =
      typeof event['message'] === 'object' && event['message'] !== null
        ? (event['message'] as Readonly<Record<string, unknown>>)
        : {};
    const blocks = blocksOf(message['content']);
    if (type === 'user') {
      // A user line with no text holds only tool results: not a turn.
      if (blocks.texts.length === 0) continue;
      flush();
      held.pending = { role: 'user', at, texts: blocks.texts, tools: [], messageId: null };
      flush();
      continue;
    }
    if (blocks.texts.length === 0 && blocks.tools.length === 0) continue;
    const messageId = stringOf(message['id']);
    const current = held.pending;
    if (current !== null && messageId !== null && current.messageId === messageId) {
      // Read backwards: this line comes before the one already held.
      current.texts.unshift(...blocks.texts);
      current.tools.unshift(...blocks.tools);
      current.at = at ?? current.at;
      continue;
    }
    flush();
    held.pending = { role: 'assistant', at, texts: blocks.texts, tools: blocks.tools, messageId };
  }
  flush();
  const byPlan = new Map<string, readonly PlanCall[]>();
  for (const [name, found] of groups) byPlan.set(name, found.toReversed().flat());
  return { sessionId, startedAt: firstAt, lastAt, totalTurns: total, newest, plans, planCalls: byPlan, lastExit };
}

/** How many session transcripts a Claude Code project folder holds. */
export async function countTranscripts(projectDir: string): Promise<number> {
  return (await entries(projectDir)).files.filter((name) => SESSION_FILE.test(name)).length;
}

/**
 * Packs the newest sessions' transcripts; returns how many sessions and turns it packed. `source` tags each one with
 * the sibling folder it came from (a subfolder's area, or a worktree); the repo's own folder passes none.
 */
export async function collectTranscripts(
  draft: BundleDraft,
  projectDir: string,
  source?: { readonly slug: string; readonly kind: ClaudeTransferSourceKind; readonly area: string | null },
  /** A parent folder's sessions matched to the repo (D12): only these are looked at. */
  only?: ReadonlySet<string>,
  /** Plans only: record the plans the sessions name and pack nothing. */
  referencesOnly = false,
): Promise<{ readonly sessions: number; readonly turns: number }> {
  const { transcriptSessions: sessionCount, turnsPerSession, maxTurnBytes } = draft.bounds;
  if (sessionCount === 0) return { sessions: 0, turns: 0 };
  const candidates: { sessionId: string; absolute: string; mtimeMs: number }[] = [];
  for (const name of (await entries(projectDir)).files) {
    const found = SESSION_FILE.exec(name)?.[1];
    const sessionId =
      found === undefined ||
      (only !== undefined && !only.has(found)) ||
      !draft.chooser.keeps('transcript', found, source?.slug ?? null)
        ? undefined
        : found;
    const absolute = path.join(projectDir, name);
    const facts = sessionId === undefined ? null : await fileFacts(absolute);
    if (sessionId !== undefined && facts !== null) candidates.push({ sessionId, absolute, mtimeMs: facts.mtimeMs });
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const read: (SessionRead & { readonly mtimeMs: number })[] = [];
  for (const candidate of candidates.slice(0, sessionCount + EXTRA_CANDIDATES)) {
    const session = await readSession(candidate.absolute, candidate.sessionId, turnsPerSession, draft.claudeHome);
    if (session.totalTurns > 0) read.push({ ...session, mtimeMs: candidate.mtimeMs });
  }
  read.sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '') || b.mtimeMs - a.mtimeMs);
  let turns = 0;
  const kept = read
    .filter((session) => !draft.files.has(`${P.transcriptsDir}/${session.sessionId}.json`))
    .slice(0, sessionCount);
  for (const session of kept.toReversed()) draft.recordPlanCalls(session.planCalls, session.plans, session.lastExit);
  for (const session of kept) {
    const bundled = `${P.transcriptsDir}/${session.sessionId}.json`;
    draft.mentions([...session.plans].join('\n'), bundled);
    if (referencesOnly) continue;
    const ordered = [...session.newest].reverse();
    const keptFrom = session.totalTurns - ordered.length;
    let cutTurns = 0;
    const out: ClaudeTranscriptTurn[] = ordered.map((turn, position) => {
      const packed = draft.packField(bundled, `turns[${String(position)}].text`, turn.texts.join('\n\n'), maxTurnBytes);
      if (packed.cut) cutTurns += 1;
      return {
        index: keptFrom + position,
        role: turn.role,
        at: turn.at,
        text: packed.text,
        textTruncated: packed.cut,
        tools: turn.tools,
      };
    });
    if (keptFrom > 0) draft.cut(bundled, 'turns_cut', ordered.length, session.totalTurns);
    if (cutTurns > 0) draft.cut(bundled, 'turn_cut', ordered.length - cutTurns, ordered.length);
    const transcript: ClaudeTranscript = {
      sessionId: session.sessionId,
      startedAt: session.startedAt,
      lastAt: session.lastAt,
      totalTurns: session.totalTurns,
      keptFrom,
      turns: out,
      ...(source === undefined ? {} : { source }),
    };
    draft.json(bundled, transcript);
    turns += out.length;
  }
  return referencesOnly ? { sessions: 0, turns: 0 } : { sessions: kept.length, turns };
}
