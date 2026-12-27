/** A journal in memory (tests, the gallery). The rules are the store's: append-only, ordered by `seq`. */
import type { JournalEntry, JournalPort, JournalRecord, OpenTurn } from './types.ts';

export function memoryJournal(): JournalPort & { readonly entries: readonly JournalEntry[] } {
  const entries: JournalEntry[] = [];
  return {
    entries,
    append(record: JournalRecord, at: number) {
      const entry: JournalEntry = { seq: entries.length + 1, at, record };
      entries.push(entry);
      return Promise.resolve(entry);
    },
    forTurn: (turnId) =>
      Promise.resolve(entries.filter((entry) => 'turnId' in entry.record && entry.record.turnId === turnId)),
    forSession: (sessionId, kinds) =>
      Promise.resolve(
        entries.filter(
          (entry) => entry.record.sessionId === sessionId && (kinds === undefined || kinds.includes(entry.record.kind)),
        ),
      ),
    openTurns: () => Promise.resolve(openTurnsOf(entries)),
  };
}

/** The turns `entries` started and never ended (a paused one is open too), in the order they started. */
export function openTurnsOf(entries: readonly JournalEntry[]): OpenTurn[] {
  const open = new Map<string, OpenTurn>();
  for (const { record } of entries) {
    if (record.kind === 'turn.started') open.set(record.turnId, { ...pick(record), paused: false });
    else if (record.kind === 'turn.paused') {
      const known = open.get(record.turnId);
      if (known !== undefined) open.set(record.turnId, { ...known, paused: true });
    } else if (record.kind === 'step' || record.kind === 'tool.started') {
      // Work after a pause means a later engine resumed it: open, and running again.
      const known = open.get(record.turnId);
      if (known?.paused === true) open.set(record.turnId, { ...known, paused: false });
    } else if (record.kind === 'turn.ended') open.delete(record.turnId);
  }
  return [...open.values()];
}

const pick = (record: { readonly sessionId: string; readonly turnId: string }) => ({
  sessionId: record.sessionId,
  turnId: record.turnId,
});
