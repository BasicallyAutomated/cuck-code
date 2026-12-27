/**
 * A long session's saved turns, shaped like the one that ground the app (2026-11-29: 1,716 turns imported from a
 * Claude Code transcript; its newest 100 turns were 2.1 MB as the message list sent them, 868 tool calls, a reply of
 * 144 calls among them, arguments up to 17 KB, results up to 2.7 KB). Deterministic: turn `i` is always the same.
 * Synthetic text only (no person's content), ASCII, so characters and bytes agree.
 */
import type { Step, Turn } from '@cuckcode/agent-runtime';

export const BIG_SESSION_TURNS = 1_716;
/** Every `HUGE_EVERY`th turn is a reply of `HUGE_CALLS` tool calls; the others make `SMALL_CALLS`. */
export const HUGE_EVERY = 25;
export const HUGE_CALLS = 144;
export const SMALL_CALLS = 3;
/** Every `THINKING_EVERY`th turn's first step carries reasoning this long. */
export const THINKING_EVERY = 7;
export const THINKING_CHARS = 5_000;

const filler = (seed: number, length: number): string => {
  const words = ['alpha', 'render', 'node', 'queue', 'socket', 'frame', 'cache', 'grid', 'shader', 'mesh'];
  let text = '';
  for (let i = 0; text.length < length; i += 1) text += `${words[(seed + i) % words.length] ?? 'x'} `;
  return text.slice(0, length);
};

/** The `n`th call's arguments: mostly a short command, every 8th a file written whole (8 KB). */
export function callInput(turn: number, n: number): unknown {
  return n % 8 === 7
    ? { file_path: `src/render/node_${String(turn)}_${String(n)}.py`, content: filler(turn + n, 8_000) }
    : { command: `grep -n "${filler(turn * 7 + n, 40).trim()}" shared/scor_file.py | head`, description: 'Look' };
}

/** The `n`th call's result: mostly 860 characters, every 5th 2,700. */
export const callOutput = (turn: number, n: number): string => filler(turn * 3 + n, n % 5 === 4 ? 2_700 : 860);

export const callId = (turn: number, n: number): string => `toolu_${String(turn).padStart(5, '0')}_${String(n)}`;

/** A turn's id: a fixed UUID per index (the routes check the shape). */
export const turnId = (index: number): string => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;

export function bigTurn(sessionId: string, index: number, startedAt: number): Turn {
  const calls = index % HUGE_EVERY === HUGE_EVERY - 1 ? HUGE_CALLS : SMALL_CALLS;
  const steps: Step[] = [];
  let at = 0;
  for (let n = 0; n < calls; n += 1) {
    steps.push({
      kind: 'model',
      index: at++,
      text: '',
      toolCalls: [{ id: callId(index, n), name: n % 8 === 7 ? 'Write' : 'Bash', input: callInput(index, n) }],
      stopReason: 'tool_use',
      modelId: 'anthropic/claude-opus-5-5',
      tier: null,
      ...(n === 0 && index % THINKING_EVERY === 0
        ? { thinking: filler(index, THINKING_CHARS), thinkingMs: 4_000 }
        : {}),
    });
    steps.push({
      kind: 'tool',
      index: at++,
      call: { id: callId(index, n), name: 'Bash', input: callInput(index, n) },
      outcome: { ok: true, value: callOutput(index, n) },
      decision: 'mode',
      durationMs: 40,
    });
  }
  steps.push({
    kind: 'model',
    index: at,
    text: `Turn ${String(index)} done. ${filler(index, 1_500)}`,
    toolCalls: [],
    stopReason: 'end_turn',
    modelId: 'anthropic/claude-opus-5-5',
    tier: null,
  });
  return {
    id: turnId(index),
    sessionId,
    status: 'done',
    input: `Step ${String(index)}: ${filler(index + 1, 200)}`,
    steps,
    startedAt,
    endedAt: startedAt + 60_000,
    error: null,
  };
}
