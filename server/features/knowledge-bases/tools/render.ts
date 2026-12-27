/**
 * The shape every system-aware knowledge tool answers in: a count, whether anything was cut, and the text inside the
 * untrusted envelope (repo text is data, never instructions). A host refusal or gap passes through in words.
 */
import { untrusted } from '@cuckcode/agent-runtime';
import type { AgentToolResult } from '../../../../packages/agent-runtime/src/tools/types.ts';
import type { ToolAnswer } from './access.ts';

/** One answer's text is cut here (and marked), whatever a tool asked for. */
export const MAX_TOOL_CHARS = 12_000;

export interface ToolValue {
  readonly count: number;
  readonly truncated: boolean;
  readonly text: string;
}

export function outcome(answer: ToolAnswer<ToolValue>): AgentToolResult<unknown> {
  if (!answer.ok) return { ok: false, reason: answer.reason, message: answer.message };
  const cut = answer.value.text.length > MAX_TOOL_CHARS;
  const text = cut
    ? `${answer.value.text.slice(0, MAX_TOOL_CHARS)}\n… (cut at ${String(MAX_TOOL_CHARS)} characters)`
    : answer.value.text;
  return {
    ok: true,
    value: {
      count: answer.value.count,
      truncated: answer.value.truncated || cut,
      result: untrusted('knowledge', text),
    },
  };
}
