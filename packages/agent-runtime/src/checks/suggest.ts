/**
 * Suggestions to switch a check off (A2b.16): a check that ran at least `minRuns` times in a project and never caught
 * anything is SUGGESTED off. It is never switched off by this: the suggestion waits for a person, and only their
 * accept (`acceptSuggestion`) changes the project's switch. A check that is required somewhere (a proof, a risky
 * action) is still suggested only for the tasks where it is optional: required runs never count. Pure.
 */
import { CHECK_KINDS, type CheckKind } from './kinds.ts';
import type { CheckBudgetLevel, CheckSwitches } from './presets.ts';

/** One check run's outcome, as the host records it. */
export interface CheckRunOutcome {
  readonly kind: CheckKind;
  readonly projectId: string;
  /** It found something: the reviewer escalated, the verifier disagreed, a mutant survived, the critic objected… */
  readonly caught: boolean;
  /** It ran because something required it (those runs are never evidence for switching it off). */
  readonly required: boolean;
}

export interface OffSuggestion {
  readonly kind: CheckKind;
  readonly runs: number;
  readonly caught: 0;
}

export const DEFAULT_MIN_RUNS = 20;

export function suggestOff(
  outcomes: readonly CheckRunOutcome[],
  projectId: string,
  switches: CheckSwitches,
  dismissed: readonly CheckKind[],
  minRuns: number = DEFAULT_MIN_RUNS,
): OffSuggestion[] {
  const out: OffSuggestion[] = [];
  for (const kind of CHECK_KINDS) {
    if (switches[kind] === 'off' || dismissed.includes(kind)) continue;
    const runs = outcomes.filter(
      (outcome) => outcome.kind === kind && outcome.projectId === projectId && !outcome.required,
    );
    if (runs.length >= minRuns && runs.every((outcome) => !outcome.caught))
      out.push({ kind, runs: runs.length, caught: 0 });
  }
  return out;
}

/** The project level after a person accepts a suggestion: that one switch off, everything else as it was. */
export function acceptSuggestion(level: CheckBudgetLevel | null, kind: CheckKind): CheckBudgetLevel {
  return { preset: level?.preset ?? null, switches: { ...(level?.switches ?? {}), [kind]: 'off' } };
}
