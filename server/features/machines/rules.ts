/**
 * Machine rules and the three levels (A3.2; DESIGN.md § Architecture › Machines). Pure: who may use a machine, and
 * how far, from its rules, its opt-in and where it runs.
 *
 *   none < sandbox (create containers) < direct (tool-host as the login user, in a synced folder) < full (a shell)
 *
 * - Off (the owner has not opted the machine in) or revoked: nobody gets anything, the owner included.
 * - Tagged `kiosk` (A3.15): the same, until the tag is removed by hand.
 * - The owner holds `full` on their own machine; anyone else starts at `none`.
 * - A GRANT that matches the person (everyone, an organisation they belong to, or them) raises them to its level.
 * - A DENY that matches takes its level and every level above it away, for the owner too. DENY always wins.
 * - The server's own host is capped at `sandbox`, whatever the rules say: Direct and Full there would run the
 *   AI as the server's login user beside the server's secrets.
 *
 * Local mode (L.8; `localLevel`) has one person and no org or person rules: a paired machine belongs to the app, and
 * its own CEILING decides (none < sandbox < direct < full, sandbox by default). Off, revoked and kiosk still mean
 * nothing, and the app's own machine is not capped: the person chose Direct for it, or it stays at Sandbox.
 */

export const MACHINE_LEVELS = ['sandbox', 'direct', 'full'] as const;
export type MachineLevel = (typeof MACHINE_LEVELS)[number];
export type EffectiveLevel = MachineLevel | 'none';

export type RuleSubject =
  | { readonly kind: 'everyone' }
  | { readonly kind: 'org'; readonly id: string }
  | { readonly kind: 'user'; readonly id: string };

export interface MachineRule {
  readonly id: string;
  readonly subject: RuleSubject;
  readonly effect: 'grant' | 'deny';
  readonly level: MachineLevel;
}

export interface MachineFacts {
  readonly ownerId: string;
  readonly workerEnabled: boolean;
  readonly revoked: boolean;
  readonly isHubHost: boolean;
  readonly rules: readonly MachineRule[];
  /** The fleet's tags on the machine (A3.15): a `kiosk` is never a target, not even for its owner, until untagged. */
  readonly tags?: readonly string[];
}

/** What local mode reads (`localLevel`): the machine's own ceiling instead of rules and organisations. */
export interface LocalMachineFacts {
  readonly workerEnabled: boolean;
  readonly revoked: boolean;
  readonly ceiling: EffectiveLevel;
  readonly tags?: readonly string[];
}

export interface Person {
  readonly userId: string;
  /** The organisations the person is a member of. */
  readonly orgIds: readonly string[];
}

const RANK: Readonly<Record<EffectiveLevel, number>> = { none: 0, sandbox: 1, direct: 2, full: 3 };
const BY_RANK: readonly EffectiveLevel[] = ['none', 'sandbox', 'direct', 'full'];

export const rank = (level: EffectiveLevel): number => RANK[level];
export const atLeast = (held: EffectiveLevel, wanted: MachineLevel): boolean => RANK[held] >= RANK[wanted];

function matches(subject: RuleSubject, person: Person): boolean {
  switch (subject.kind) {
    case 'everyone':
      return true;
    case 'org':
      return person.orgIds.includes(subject.id);
    case 'user':
      return subject.id === person.userId;
  }
}

export interface Resolution {
  readonly level: EffectiveLevel;
  /** Why it is what it is (the panel shows it; tests assert it). */
  readonly reason:
    | 'off'
    | 'revoked'
    | 'owner'
    | 'granted'
    | 'no_rule'
    | 'denied'
    | 'hub_host'
    | 'kiosk'
    /** L.20: an AutoHUB agent, capped at the highest level the hub grants this app. */
    | 'hub_limit'
    /** Accounts phase 5: not assigned to the person, who is not one of this app's admins: not theirs to see. */
    | 'unassigned'
    /** Accounts phase 5: someone who is not an admin, nor paired it, holds it because an admin assigned it to them. */
    | 'assigned'
    /** The same, assigned to them in the hub's Stockyard (../app-link/stockyard.ts). */
    | 'stockyard';
}

/** The highest level `person` may use `machine` at. */
export function effectiveLevel(machine: MachineFacts, person: Person): Resolution {
  if (machine.revoked) return { level: 'none', reason: 'revoked' };
  if (!machine.workerEnabled) return { level: 'none', reason: 'off' };
  if (machine.tags?.includes('kiosk') === true) return { level: 'none', reason: 'kiosk' };
  const applying = machine.rules.filter((rule) => matches(rule.subject, person));
  let held: EffectiveLevel = machine.ownerId === person.userId ? 'full' : 'none';
  let reason: Resolution['reason'] = held === 'full' ? 'owner' : 'no_rule';
  for (const rule of applying) {
    if (rule.effect === 'grant' && RANK[rule.level] > RANK[held]) {
      held = rule.level;
      reason = 'granted';
    }
  }
  for (const rule of applying) {
    if (rule.effect !== 'deny') continue;
    const ceiling = BY_RANK[RANK[rule.level] - 1] ?? 'none';
    if (RANK[held] > RANK[ceiling]) {
      held = ceiling;
      reason = 'denied';
    }
  }
  if (machine.isHubHost && RANK[held] > RANK.sandbox) return { level: 'sandbox', reason: 'hub_host' };
  return { level: held, reason };
}

/**
 * Local mode's level (L.8): the machine's own ceiling, the only person being the app's. Off, revoked or kiosk mean
 * none, as in server mode; a `none` ceiling reads as off. The reason is `owner` (the person set it) or `off`.
 */
export function localLevel(machine: LocalMachineFacts): Resolution {
  // Written apart from `effectiveLevel` on purpose: scripts/verify/machines.ts mutates that one's lines by their text.
  const off = !machine.workerEnabled || machine.ceiling === 'none';
  if (machine.revoked) return { level: 'none', reason: 'revoked' };
  if (machine.tags?.includes('kiosk') === true) return { level: 'none', reason: 'kiosk' };
  return off ? { level: 'none', reason: 'off' } : { level: machine.ceiling, reason: 'owner' };
}

/** Whether `person` may see the machine at all (it shows in their list): its owner, or any level above none. */
export function canSee(machine: MachineFacts, person: Person): boolean {
  if (machine.ownerId === person.userId) return true;
  return effectiveLevel(machine, person).level !== 'none';
}
