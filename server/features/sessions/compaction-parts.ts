/**
 * The "Conversation compacted" divider, from history (2026-11-24): every compaction the session's journal holds,
 * manual or automatic, becomes a `compaction` part on the reply it followed (the newest turn started before the record
 * was written; an automatic compaction is written before its own turn starts, so it follows the turn before). The part
 * is made when messages are listed: it is never saved on a turn, so the model's history never carries it.
 */
import type { JournalEntry } from '@cuckcode/agent-runtime';
import type { Message, MessagePart } from '../../../src/api/contract/index.ts';

const iso = (at: number): string => new Date(at).toISOString();

export function compactionParts(entries: readonly JournalEntry[]): ReadonlyMap<string, readonly MessagePart[]> {
  const byTurn = new Map<string, MessagePart[]>();
  let anchor: string | null = null;
  const rewound = new Set<string>();
  for (const { record, at } of [...entries].sort((a, b) => a.seq - b.seq)) {
    if (record.kind === 'turn.started') anchor = record.turnId;
    else if (record.kind === 'rewind') rewound.add(record.fromTurnId);
    else if (record.kind === 'restore') for (const turnId of record.turnIds) rewound.delete(turnId);
    else if (record.kind === 'compaction' && anchor !== null) {
      const parts = byTurn.get(anchor) ?? [];
      parts.push({
        type: 'compaction',
        at: iso(at),
        tokensBefore: record.tokensBefore ?? null,
        tokensAfter: record.tokensAfter ?? null,
        focus: record.focus ?? null,
        trigger: record.trigger ?? 'automatic',
      });
      byTurn.set(anchor, parts);
    }
  }
  for (const turnId of rewound) byTurn.delete(turnId);
  return byTurn;
}

/** The reply messages with their compaction parts appended. */
export function withCompactions(messages: readonly Message[], entries: readonly JournalEntry[]): readonly Message[] {
  const parts = compactionParts(entries);
  if (parts.size === 0) return messages;
  return messages.map((message) => {
    const extra = message.role === 'assistant' ? parts.get(message.id) : undefined;
    return extra === undefined ? message : { ...message, parts: [...(message.parts ?? []), ...extra] };
  });
}
