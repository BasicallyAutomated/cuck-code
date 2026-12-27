/**
 * Claude Code's own transcript file, read (pure; ./claude-transcripts.ts does the files and the database). Claude Code
 * writes one JSON line per event to `<config folder>/projects/<folder>/<session id>.jsonl`: `user` lines (a person's
 * words, or the results of the tools it called), `assistant` lines (its words and tool calls), and others (summaries,
 * system notes) that are skipped. Each line carries the session id and the working folder (`cwd`).
 *
 * A TURN starts at a person's words and runs to the next: the answer's text and the tools it called, each tool's
 * output cut to `OUTPUT_CHARS` (a transcript can hold megabytes of output; this app keeps what a reader needs: what
 * was asked, what was answered, which tools ran on what, and whether they worked). Lines Claude Code marks as its own
 * (`isMeta`, slash-command echoes, a subagent's own lines) are not the person's turns.
 *
 * Read from a byte offset: only whole lines count (a line still being written waits), and the last turn counts only
 * once it is finished (it ends in words with no tool call after them, or the file has been quiet long enough), so the
 * next read starts where the unfinished turn starts and nothing is read twice. Words with no tool call after them
 * count as the end only once the file has settled (Claude Code writes a turn's words and its next tool call as two
 * lines, so a read between them must not close the turn).
 */
import { createHash } from 'node:crypto';
import type { Step, StepToolCall } from '@cuckcode/agent-runtime';

/** The most of a tool's output a turn keeps. */
export const OUTPUT_CHARS = 2_000;
/** The most of a person's message or an answer's words a turn keeps. */
export const TEXT_CHARS = 100_000;

export interface TranscriptTurn {
  readonly id: string;
  readonly input: string;
  readonly steps: readonly Step[];
  readonly startedAt: number;
  readonly endedAt: number;
}

export interface TranscriptRead {
  /** The working folder the session ran in (its first line that says one), or null when none has yet. */
  readonly cwd: string | null;
  /** Claude Code's own session id (its lines say it), or null. */
  readonly engineSessionId: string | null;
  /** The finished turns from the offset on. */
  readonly turns: readonly TranscriptTurn[];
  /** Where the next read starts: the first byte of the unfinished turn, or past the last whole line. */
  readonly nextOffset: number;
}

type Json = Record<string, unknown>;

const record = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const cut = (value: string, max: number): string => (value.length <= max ? value : `${value.slice(0, max)}… (cut)`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A turn id from Claude Code's line id: the line's uuid when it is one, else a uuid made from it. */
export function turnIdOf(lineId: string): string {
  if (UUID.test(lineId)) return lineId.toLowerCase();
  const hex = createHash('sha256').update(`claude-code-line:${lineId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function blocksOf(message: unknown): Json[] {
  const content = record(message)?.['content'];
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  if (!Array.isArray(content)) return [];
  return content.map(record).filter((block): block is Json => block !== null);
}

/** Whether a person-side line is Claude Code's own note (a slash command's echo, a caveat), not the person's words. */
function isOwnNote(line: Json, words: string): boolean {
  if (line['isMeta'] === true) return true;
  const start = words.trimStart();
  return (
    start.startsWith('<command-') ||
    start.startsWith('<local-command-') ||
    // A background task's notice Claude Code queued into the session (a task that ended, or one a stop cut short).
    start.startsWith('<task-notification>') ||
    start.startsWith('Caveat: ') ||
    start.startsWith('[Request interrupted')
  );
}

function outputOf(block: Json): string {
  const content = block['content'];
  if (typeof content === 'string') return content;
  if (Array.isArray(content))
    return content
      .map((part) => text(record(part)?.['text']))
      .filter((part) => part !== '')
      .join('\n');
  return '';
}

interface Building {
  readonly id: string;
  readonly input: string;
  readonly startByte: number;
  readonly startedAt: number;
  endedAt: number;
  readonly steps: Step[];
}

const timeOf = (line: Json, fallback: number): number => {
  const parsed = Date.parse(text(line['timestamp']));
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * How long the file has been unchanged: `active` (just written), `settled` (a few seconds: a turn ending in words is
 * over), `quiet` (long enough that an unfinished last turn was stopped: it is taken as it is).
 */
export type TranscriptIdle = 'active' | 'settled' | 'quiet';

/**
 * Reads `bytes` (the file from `offset` on). `now`: the time a line without a timestamp is given. `atEnd`: the bytes
 * reach the file's end. When they do not (a read window that stops mid-file), the last turn is never closed, however
 * quiet the file: its next lines are in the next read, and closing it there dropped them (2026-11-29: an imported
 * 200 MB session lost the tail of 22 of its 1,715 turns at the reader's 8 MiB chunk ends).
 */
export function readTranscript(
  bytes: Buffer,
  offset: number,
  idle: TranscriptIdle,
  now: number,
  atEnd = true,
): TranscriptRead {
  let cwd: string | null = null;
  let engineSessionId: string | null = null;
  const done: TranscriptTurn[] = [];
  const toolNames = new Map<string, StepToolCall>();
  let current: Building | null = null;
  let position = 0;
  let wholeEnd = 0;
  const finish = (turn: Building): void => {
    done.push({ id: turn.id, input: turn.input, steps: turn.steps, startedAt: turn.startedAt, endedAt: turn.endedAt });
  };
  while (position < bytes.length) {
    const newline = bytes.indexOf(0x0a, position);
    if (newline === -1) break; // a line still being written
    const start = position;
    position = newline + 1;
    wholeEnd = position;
    let line: Json | null;
    try {
      line = record(JSON.parse(bytes.subarray(start, newline).toString('utf8')));
    } catch {
      line = null;
    }
    if (line === null || line['isSidechain'] === true) continue;
    if (cwd === null && typeof line['cwd'] === 'string' && line['cwd'] !== '') cwd = line['cwd'];
    if (engineSessionId === null && typeof line['sessionId'] === 'string' && line['sessionId'] !== '')
      engineSessionId = line['sessionId'];
    const at = timeOf(line, now);
    const blocks = blocksOf(line['message']);
    if (line['type'] === 'user') {
      const results = blocks.filter((block) => block['type'] === 'tool_result');
      if (results.length > 0) {
        if (current === null) continue;
        for (const block of results) {
          const call = toolNames.get(text(block['tool_use_id']));
          if (call === undefined) continue;
          const output = cut(outputOf(block), OUTPUT_CHARS);
          current.steps.push({
            kind: 'tool',
            index: current.steps.length,
            call,
            outcome:
              block['is_error'] === true
                ? {
                    ok: false,
                    reason: 'failed',
                    message:
                      output === ''
                        ? `${call.name} failed and returned no text (a command that exits non-zero without output, such as grep with no match, looks like this)`
                        : output,
                  }
                : { ok: true, value: output },
            decision: 'host',
            durationMs: 0,
          });
        }
        current.endedAt = at;
        continue;
      }
      const words = blocks
        .filter((block) => block['type'] === 'text')
        .map((block) => text(block['text']))
        .join('\n')
        .trim();
      if (words === '' || isOwnNote(line, words)) continue;
      if (current !== null) finish(current);
      current = {
        id: turnIdOf(text(line['uuid']) || String(offset + start)),
        input: cut(words, TEXT_CHARS),
        startByte: offset + start,
        startedAt: at,
        endedAt: at,
        steps: [],
      };
      continue;
    }
    if (line['type'] !== 'assistant' || current === null) continue;
    const message = record(line['message']);
    const words = blocks
      .filter((block) => block['type'] === 'text')
      .map((block) => text(block['text']))
      .join('');
    const calls: StepToolCall[] = blocks
      .filter((block) => block['type'] === 'tool_use' && typeof block['name'] === 'string')
      .map((block) => ({
        id: text(block['id']) || `call_${String(start)}`,
        name: text(block['name']),
        input: block['input'],
      }));
    for (const call of calls) toolNames.set(call.id, call);
    if (words === '' && calls.length === 0) continue;
    current.steps.push({
      kind: 'model',
      index: current.steps.length,
      text: cut(words, TEXT_CHARS),
      toolCalls: calls,
      stopReason: calls.length > 0 ? 'tool_use' : 'end_turn',
      modelId: typeof message?.['model'] === 'string' ? message['model'] : null,
      tier: null,
    });
    current.endedAt = at;
  }
  if (current === null) return { cwd, engineSessionId, turns: done, nextOffset: offset + wholeEnd };
  const last = current.steps.at(-1);
  const answered = last?.kind === 'model' && last.toolCalls.length === 0 && last.text !== '';
  if (atEnd && ((answered && idle !== 'active') || idle === 'quiet')) {
    finish(current);
    return { cwd, engineSessionId, turns: done, nextOffset: offset + wholeEnd };
  }
  return { cwd, engineSessionId, turns: done, nextOffset: current.startByte };
}
