/**
 * What a transcript shows (2026-12-21): the person's messages, the AI's words, its thinking, its
 * tool calls, and its work cards (edits, commands, test runs, checkpoints, the crew's sub-agents). Each can be hidden;
 * nothing that waits on the person ever is (a pending edit, a command to allow, a question, an approval): hiding it
 * would stall the chat with nothing on screen to say why.
 */
import type { AgentPart, Message } from '../../api/contract/index.ts';
import type { ReplyFlowItem } from './reply-flow.ts';

export const TRANSCRIPT_SHOWS = ['mine', 'replies', 'thinking', 'tools', 'work'] as const;
export type TranscriptShow = (typeof TRANSCRIPT_SHOWS)[number];

/** The kinds hidden (empty: everything shows). */
export type TranscriptFilter = ReadonlySet<TranscriptShow>;

export const SHOW_EVERYTHING: TranscriptFilter = new Set();

/** The cards that record work done (and never ask anything once settled). Any other card is never hidden. */
const WORK_CARDS: ReadonlySet<AgentPart['type']> = new Set([
  'file_edit',
  'command',
  'test_run',
  'checkpoint',
  'subagent_started',
  'subagent_result',
  'model_route',
]);

/** A card the person still has to act on: never hidden. */
export function waitsOnPerson(part: AgentPart): boolean {
  if (!WORK_CARDS.has(part.type)) return true;
  return 'status' in part && part.status === 'pending';
}

/** What an item of a reply is, for the filter; null: it always shows (a chat-only part, a card that waits). */
export function showOf(item: ReplyFlowItem): TranscriptShow | null {
  switch (item.kind) {
    case 'text':
      return 'replies';
    case 'thinking':
      return 'thinking';
    case 'tool':
      return 'tools';
    case 'agent':
      return waitsOnPerson(item.part) ? null : 'work';
    case 'part':
      return null;
  }
}

/** The reply's items the filter shows, in their order. */
export function filterReply(items: readonly ReplyFlowItem[], hidden: TranscriptFilter): ReplyFlowItem[] {
  if (hidden.size === 0) return [...items];
  return items.filter((item) => {
    const show = showOf(item);
    return show === null || !hidden.has(show);
  });
}

/**
 * Whether a message's row shows at all: the person's own words unless `mine` is hidden (a supervisor's or the system's
 * note always shows); a reply while it runs, when it failed or stopped, or when anything of it still shows.
 */
export function rowShown(message: Message, items: () => readonly ReplyFlowItem[], hidden: TranscriptFilter): boolean {
  if (hidden.size === 0) return true;
  if (message.role === 'user') return message.author?.kind === 'system' || !hidden.has('mine');
  if (message.status !== 'complete') return true;
  return filterReply(items(), hidden).length > 0;
}
