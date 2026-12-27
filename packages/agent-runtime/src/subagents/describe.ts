/**
 * The crew card's live "doing now" line, written from a subagent's current tool call (§ Subagents you can see):
 * the tool's name and the one input that says what it is about (the path, the command, the query). It is data, not
 * a sentence: the card puts it after its own localized lead-in, so nothing here is English to translate.
 */
import type { StepToolCall } from '../types.ts';

/** The input fields that name what a call is about, most telling first. */
const TELLING_FIELDS = ['path', 'command', 'pattern', 'query', 'url', 'file', 'target', 'name', 'title'] as const;

const MAX_LINE = 80;

function clip(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= MAX_LINE ? line : `${line.slice(0, MAX_LINE - 1)}…`;
}

export function describeCall(call: StepToolCall): string {
  const input = call.input;
  if (typeof input === 'object' && input !== null) {
    const record = input as Readonly<Record<string, unknown>>;
    for (const field of TELLING_FIELDS) {
      const value = record[field];
      if (typeof value === 'string' && value.trim() !== '') return clip(`${call.name} ${value}`);
      if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string')) {
        return clip(`${call.name} ${value.join(' ')}`);
      }
    }
  }
  return clip(call.name);
}
