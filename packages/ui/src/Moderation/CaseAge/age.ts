/** Where a moderation case stands against its review deadline (CaseAge's rule, pure for tests). */

export type AgeState = 'onTime' | 'dueSoon' | 'overdue' | 'closed';

/** On time, due soon (the last half of the window), overdue (past the deadline), or closed. */
export function ageState(since: string, dueAt: string, closed: boolean, now: number): AgeState {
  if (closed) return 'closed';
  const start = Date.parse(since);
  const due = Date.parse(dueAt);
  if (now >= due) return 'overdue';
  return due - now <= (due - start) / 2 ? 'dueSoon' : 'onTime';
}
