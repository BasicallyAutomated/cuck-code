/**
 * Change rules (ledger A3.15; DESIGN.md § Additions 7). A tag on a machine can carry a rule about CHANGES made there:
 *
 *   ask     every action on it needs the person's say-so, whatever their mode ceiling (the mode is forced to `ask`)
 *   window  changes are made only inside a window of business time; outside it the work waits for the window
 *
 * `production` ships with `ask`. A rule is data, kept in `fleet_change_rules`. Pure here: tags and rules in, the verdict
 * out, with no clock but the one passed in. The strictest rule of the machine's tags wins.
 */
import { covers, isTimeZone, localTime, type IsoWeekday } from './schedule.ts';

export interface ChangeWindow {
  /** An IANA zone: the clock the window is read in. */
  readonly timeZone: string;
  readonly days: readonly IsoWeekday[];
  /** Minutes after local midnight, 0-1439. */
  readonly startMinute: number;
  /** 1-1440; at or before the start the window crosses midnight. */
  readonly endMinute: number;
}

export interface ChangeRule {
  readonly id: string;
  readonly tag: string;
  readonly requires: 'ask' | 'window';
  /** Present exactly when `requires` is `window`. */
  readonly window: ChangeWindow | null;
}

/** What a rule set makes of a change on a machine with these tags, now. */
export interface ChangeVerdict {
  /** Every action needs a person's approval (the mode ceiling is `ask`). */
  readonly ask: boolean;
  /** Changes wait: a `window` rule is closed right now. */
  readonly waiting: { readonly ruleId: string; readonly tag: string } | null;
}

export const OPEN: ChangeVerdict = { ask: false, waiting: null };

export const DEFAULT_CHANGE_RULES: readonly ChangeRule[] = [
  { id: 'production-ask', tag: 'production', requires: 'ask', window: null },
];

export function inWindow(window: ChangeWindow, at: Date): boolean {
  return covers(
    { id: 'rule', ...window, reservation: { memoryBytes: 1, cores: 1, maxJobs: 1 } },
    localTime(at, window.timeZone),
  );
}

export function evaluateChange(tags: readonly string[], rules: readonly ChangeRule[], at: Date): ChangeVerdict {
  let ask = false;
  let waiting: ChangeVerdict['waiting'] = null;
  for (const rule of rules) {
    if (!tags.includes(rule.tag)) continue;
    if (rule.requires === 'ask') ask = true;
    else if (rule.window !== null && !inWindow(rule.window, at)) waiting ??= { ruleId: rule.id, tag: rule.tag };
  }
  return { ask, waiting };
}

/** Why a rule set is not usable, or null (the API's check). */
export function ruleProblem(rules: readonly ChangeRule[]): string | null {
  if (rules.length > 32) return 'At most 32 change rules.';
  const ids = new Set<string>();
  for (const rule of rules) {
    if (rule.id === '' || ids.has(rule.id)) return `Rule ${rule.id || '(no id)'} is empty or repeated.`;
    ids.add(rule.id);
    if ((rule.requires === 'window') !== (rule.window !== null)) {
      return `Rule ${rule.id}: a window rule has a window, and an ask rule has none.`;
    }
    const window = rule.window;
    if (window === null) continue;
    if (!isTimeZone(window.timeZone)) return `Rule ${rule.id}: unknown time zone ${window.timeZone}.`;
    if (window.days.length === 0) return `Rule ${rule.id}: no days.`;
    if (window.startMinute < 0 || window.startMinute > 1439 || window.endMinute < 1 || window.endMinute > 1440) {
      return `Rule ${rule.id}: the window leaves the day.`;
    }
  }
  return null;
}
