/**
 * Claude Code's own notes that its transcript keeps as the person's words (2026-12-26, Sample-app). When its context fills up in a long run, Claude Code compacts its conversation and writes
 * the summary down as a `user` line; a run a restart cut off is read back from that transcript, so each summary became
 * a message in the person's name (18 of them after a day's run). They are drawn as the divider after the reply they followed, as a live run shows them. Done when messages are listed: the
 * saved turns stay as they are, so chats read in before are drawn right too.
 */
import type { Message, MessagePart } from '../../../src/api/contract/index.ts';

const SUMMARY =
  /^(?:<artifact-content-authored-by-others\/>\s[^\n]*\n)?\s*This session is being continued from a previous conversation that ran out of context\./;

/** Whether a turn's input is the summary Claude Code goes on from after compacting. */
export const isClaudeSummary = (input: string): boolean => SUMMARY.test(input);

/** The person's own words in a turn's input: without the background this app put before them. */
export const withoutTurnContext = (input: string): string => {
  if (!input.startsWith('<turn-context')) return input;
  const words = input.replace(/^<turn-context[\s\S]*<\/turn-context>\s*/, '');
  return words === '' ? input : words;
};

/** The messages with each of Claude Code's summaries taken out and a divider on the reply before it (if one is). */
export function foldClaudeSummaries(messages: readonly Message[]): readonly Message[] {
  const out: Message[] = [];
  for (const message of messages) {
    if (message.role !== 'user' || !isClaudeSummary(message.content)) {
      out.push(message);
      continue;
    }
    const before = out.at(-1);
    if (before?.role !== 'assistant') continue;
    const divider: MessagePart = {
      type: 'compaction',
      at: message.createdAt,
      tokensBefore: null,
      tokensAfter: null,
      focus: null,
      trigger: 'automatic',
      engine: 'claude-code',
    };
    out[out.length - 1] = { ...before, parts: [...(before.parts ?? []), divider] };
  }
  return out;
}
