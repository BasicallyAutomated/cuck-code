/**
 * The operating rules (HW.13; the Sample site review, 2026-11-25): the short rules for running commands and
 * reaching machines that every session starts with, whatever the project's working policy. Each one is a mistake a
 * session made in that review, so each keeps its reason in one clause.
 *
 * They ride the starting context's `environment` slot (server/features/sessions/environment-facts.ts), beside the
 * machine facts, so they are in the system prompt of every model call (never in a tool result that masking clears)
 * and a Claude Code run's SessionStart gets them too. Kept short on purpose: a small local model reads every word of
 * every call.
 */

export interface OperatingRule {
  readonly id: string;
  /** The rule, one sentence. */
  readonly rule: string;
  /** Why, in a few words (the case it came from). */
  readonly reason: string;
}

export const OPERATING_RULES: readonly OperatingRule[] = [
  {
    id: 'ops.reach-from-elsewhere',
    rule: 'Whether a service is reachable on the LAN is checked from ANOTHER machine (run_on_machine on a second box), never from the machine it runs on.',
    reason: 'a server answered on its own host and timed out from every other one',
  },
  {
    id: 'ops.timeouts',
    rule: 'Every network call gets a timeout (`curl -m 10`, `timeout 10 …`, `ssh -o ConnectTimeout=5`).',
    reason: '`curl` without `-m` hung for 120 s',
  },
  {
    id: 'ops.pipefail',
    rule: 'Start piped shell commands with `set -o pipefail`, so a failing step is not hidden by the last one.',
    reason: 'a failed build piped into `tail` read as a success',
  },
  {
    id: 'ops.tracked',
    rule: 'Before deleting a file or folder, check `git ls-files <path>`: never delete a tracked file without saying so.',
    reason: '`rm -rf` deleted a tracked lockfile',
  },
  {
    id: 'ops.host-change',
    rule: 'When the work moves to another host, re-check what names the old one: ORIGIN, base URLs and the .env file.',
    reason: 'ORIGIN still named .141 while the site ran on .6',
  },
  {
    id: 'ops.two-refusals',
    rule: 'After 2 identical infrastructure refusals (lease closed, unreachable, permission denied), stop and tell the person what failed instead of retrying.',
    reason: 'six lease-closed refusals in a row, sleeping between',
  },
  {
    id: 'ops.claims',
    rule: 'Never say "confirms", "it is live" or "works" about something untested, or that the person did or set something unless a tool result shows it; say what you ran, and a cause you have not run is a guess.',
    reason: '"It\'s live" tested only inside the server; "your cap was raised", untouched',
  },
  {
    id: 'ops.decide',
    rule: 'A detail with a sensible default (port, host, branch, file name) is yours: decide, say what you chose, carry on. Do only what was asked (no unasked deploys), and stop when told to pause.',
    reason: 'a turn parked asking for a port',
  },
];

/** The section's heading. */
export const OPERATING_RULES_LABEL = 'Operating rules';

/** One rule as the prompt shows it. */
export const operatingRuleLine = (rule: OperatingRule): string => `- ${rule.rule} (Why: ${rule.reason}.)`;

/** The rules as the text a session starts with. */
export function operatingRulesText(): string {
  return [`${OPERATING_RULES_LABEL}:`, ...OPERATING_RULES.map(operatingRuleLine)].join('\n');
}
