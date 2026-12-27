/** Message grouping: consecutive messages from one author, each within a few minutes of the one before. */
import type { MessageGroupItem } from '@cuckcode/ui/internal/types.ts';

/** Two messages from one author this close together (minutes) belong to one group, by default. */
export const MESSAGE_GROUP_MINUTES = 5;

const MS_PER_MINUTE = 60_000;

/**
 * Whether `current` starts a new group after `previous` (the message just before it, if any): a different author,
 * a gap of more than `withinMinutes`, or an unreadable time. Use it per row in a virtualized timeline to set
 * MessageFrame's `groupStart`.
 */
export function startsMessageGroup(
  previous: Pick<MessageGroupItem, 'authorId' | 'time'> | undefined,
  current: Pick<MessageGroupItem, 'authorId' | 'time'>,
  withinMinutes: number = MESSAGE_GROUP_MINUTES,
): boolean {
  if (previous?.authorId !== current.authorId) return true;
  const gap = Date.parse(current.time) - Date.parse(previous.time);
  return !(gap >= 0 && gap <= withinMinutes * MS_PER_MINUTE);
}

/** Splits messages, in order, into groups (each a non-empty run of the input). */
export function groupMessages<T extends MessageGroupItem>(
  items: readonly T[],
  withinMinutes: number = MESSAGE_GROUP_MINUTES,
): T[][] {
  const groups: T[][] = [];
  let previous: T | undefined;
  for (const item of items) {
    const last = groups.at(-1);
    if (last === undefined || startsMessageGroup(previous, item, withinMinutes)) groups.push([item]);
    else last.push(item);
    previous = item;
  }
  return groups;
}
