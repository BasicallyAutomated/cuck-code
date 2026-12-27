/**
 * A session's saved turns as another reader sees them: what each was asked, how it ended, the model's words and the
 * tools it called with each one's target and a short part of its output, every text cut short. One view for the MCP
 * `read_session` (../mcp/tools/sessions.ts) and this app's agent's `read_session` (./session-messages.ts). Read from
 * the turn rows only; the caller has checked the reader may read the session.
 */
import type { Step, Turn } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { sessionsDb } from './store.ts';

/** The most a field of a read answer carries. */
export const TEXT_CHARS = 4_000;
export const OUTPUT_CHARS = 500;
const TARGET_CHARS = 200;

export const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max)}… (cut)`);
const json = (value: unknown): unknown => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);

function targetOf(input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  const record = input as Record<string, unknown>;
  for (const key of ['target', 'file_path', 'path', 'command', 'pattern', 'url', 'query'])
    if (typeof record[key] === 'string') return record[key];
  return JSON.stringify(input);
}

/** One step's share of a turn as the reader sees it: the words, and each tool with its target and outcome, cut. */
export function stepView(step: Step) {
  if (step.kind === 'model')
    return {
      text: cut(step.text, TEXT_CHARS),
      tools: step.toolCalls.map((call) => ({ name: call.name, target: cut(targetOf(call.input), TARGET_CHARS) })),
    };
  return {
    tool: step.call.name,
    target: cut(targetOf(step.call.input), TARGET_CHARS),
    ok: step.outcome.ok,
    output: cut(step.outcome.ok ? JSON.stringify(step.outcome.value ?? null) : step.outcome.message, OUTPUT_CHARS),
  };
}

/** One saved turn as the reader sees it. */
export const turnView = (turn: Turn) => ({
  asked: cut(turn.input, TEXT_CHARS),
  status: turn.status,
  error: turn.error === null ? null : cut(turn.error, OUTPUT_CHARS),
  steps: turn.steps.map(stepView),
});

/** The session's last `limit` saved turns (none running, none rewound), oldest first. */
export async function savedTurns(db: Kysely<CoreTables>, sessionId: string, limit: number): Promise<Turn[]> {
  const rows = await sessionsDb(db)
    .selectFrom('agent_turns')
    .select('turn')
    .where('session_id', '=', sessionId)
    .where('status', '<>', 'running')
    .where('rewound_at', 'is', null)
    .orderBy('started_at', 'desc')
    .limit(limit)
    .execute();
  return rows.map((row) => json(row.turn) as Turn).reverse();
}
