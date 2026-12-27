/**
 * SSH target levels and what counts as a read (A6.2; DESIGN § Phases 6). Pure.
 *
 *   none < read (only the target's read commands) < write (any command)
 *
 * - Disabled: nobody gets anything, the person who added it included.
 * - The person who added the target holds `write`; anyone else starts at `none`.
 * - A GRANT matching the person (everyone, one of their organisations, or them) raises them to its level.
 * - A DENY matching them takes its level and everything above away, for the owner too. DENY always wins.
 *
 * A command is a READ only when the target's owner listed its start as one (`show`, `uptime`, `zpool status`) and it
 * carries nothing a shell could turn into a second command or a redirect. Everything else is a WRITE: there is no
 * guessing in the other direction, so an unknown command never runs as a read.
 */
import type { RuleSubject } from '../machines/rules.ts';

export const SSH_LEVELS = ['read', 'write'] as const;
export type SshLevel = (typeof SSH_LEVELS)[number];
export type EffectiveSshLevel = SshLevel | 'none';

export interface SshRule {
  readonly id: string;
  readonly subject: RuleSubject;
  readonly effect: 'grant' | 'deny';
  readonly level: SshLevel;
}

export interface SshTargetFacts {
  readonly ownerId: string;
  readonly disabled: boolean;
  readonly rules: readonly SshRule[];
}

export interface SshPerson {
  readonly userId: string;
  readonly orgIds: readonly string[];
}

export interface SshResolution {
  readonly level: EffectiveSshLevel;
  readonly reason: 'disabled' | 'owner' | 'granted' | 'no_rule' | 'denied';
}

const RANK: Readonly<Record<EffectiveSshLevel, number>> = { none: 0, read: 1, write: 2 };
const BY_RANK: readonly EffectiveSshLevel[] = ['none', 'read', 'write'];

export const sshAtLeast = (held: EffectiveSshLevel, wanted: SshLevel): boolean => RANK[held] >= RANK[wanted];

function matches(subject: RuleSubject, person: SshPerson): boolean {
  switch (subject.kind) {
    case 'everyone':
      return true;
    case 'org':
      return person.orgIds.includes(subject.id);
    case 'user':
      return subject.id === person.userId;
  }
}

/** The highest level `person` may use the target at. */
export function sshLevel(target: SshTargetFacts, person: SshPerson): SshResolution {
  if (target.disabled) return { level: 'none', reason: 'disabled' };
  const applying = target.rules.filter((rule) => matches(rule.subject, person));
  let held: EffectiveSshLevel = target.ownerId === person.userId ? 'write' : 'none';
  let reason: SshResolution['reason'] = held === 'write' ? 'owner' : 'no_rule';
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
  return { level: held, reason };
}

/** Characters that make one command line more than one command, a redirect or an expansion. */
const SHELL_SYNTAX = /[;&|<>`$(){}\\\n\r'"*?[\]~!#]/;
/** A read prefix: one to four plain words (letters, digits, `-`, `_`, `.`, `/`, `:`, `=`, `,`). */
const PREFIX = /^[A-Za-z0-9_./:=,-]+( [A-Za-z0-9_./:=,-]+){0,3}$/;

export const validReadPrefix = (prefix: string): boolean => PREFIX.test(prefix) && prefix.length <= 120;

export type CommandClass = 'read' | 'write';

/** Whether `command` is one of the target's read commands; anything not plainly one is a write. */
export function classifyCommand(command: string, readPrefixes: readonly string[]): CommandClass {
  // Syntax first, on the command as sent: a newline is a second command before it is whitespace.
  if (SHELL_SYNTAX.test(command) || /[^\S ]/.test(command.trim())) return 'write';
  const line = command.trim().replace(/ +/g, ' ');
  if (line === '') return 'write';
  for (const prefix of readPrefixes) {
    if (!validReadPrefix(prefix)) continue;
    if (line === prefix || line.startsWith(`${prefix} `)) return 'read';
  }
  return 'write';
}

/** The program a command starts (the audit's target: never the arguments). */
export function programOf(command: string): string {
  return (command.trim().split(/\s+/)[0] ?? '').slice(0, 80);
}
