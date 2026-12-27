/**
 * SSH target levels and read commands (A6.2): the cases, then mutants of the classifier and the resolver, each of
 * which must fail at least one case.
 */
import { describe, expect, it } from 'vitest';
import {
  classifyCommand,
  programOf,
  sshLevel,
  type CommandClass,
  type SshPerson,
  type SshRule,
  type SshTargetFacts,
} from '../../../server/features/ssh-targets/levels.ts';

const READS = ['show', 'uptime', 'zpool status', 'cat /etc/hostname', 'qm list'];

const CASES: readonly (readonly [string, CommandClass])[] = [
  ['show interfaces', 'read'],
  ['  uptime  ', 'read'],
  ['zpool status tank', 'read'],
  ['cat /etc/hostname', 'read'],
  ['qm list --full', 'read'],
  // Not listed, or only a prefix of a word.
  ['zpool destroy tank', 'write'],
  ['showx', 'write'],
  ['reboot', 'write'],
  ['', 'write'],
  // A read with shell syntax is a second command, a redirect or an expansion: a write.
  ['show; reboot', 'write'],
  ['uptime && reboot', 'write'],
  ['show | tee /etc/rc.conf', 'write'],
  ['cat /etc/hostname > /etc/passwd', 'write'],
  ['show $(reboot)', 'write'],
  ['show `reboot`', 'write'],
  ['uptime\nreboot', 'write'],
  ["show 'x'", 'write'],
  ['cat /etc/*', 'write'],
];

type Classifier = (command: string, reads: readonly string[]) => CommandClass;

const CLASSIFIER_MUTANTS: Readonly<Record<string, Classifier>> = {
  'every command is a read': () => 'read',
  'shell syntax ignored': (command, reads) =>
    reads.some((prefix) => command.trim() === prefix || command.trim().startsWith(`${prefix} `)) ? 'read' : 'write',
  'a prefix of a word counts': (command, reads) =>
    /[;&|<>`$]/.test(command) ? 'write' : reads.some((prefix) => command.trim().startsWith(prefix)) ? 'read' : 'write',
};

const casesPass = (classify: Classifier): boolean =>
  CASES.every(([command, expected]) => classify(command, READS) === expected);

describe('what counts as a read', () => {
  it.each(CASES)('%j is a %s', (command, expected) => {
    expect(classifyCommand(command, READS)).toBe(expected);
  });

  it('a target that lists no reads has none', () => {
    expect(classifyCommand('uptime', [])).toBe('write');
    expect(classifyCommand('uptime', ['up time; reboot'])).toBe('write');
  });

  it.each(Object.entries(CLASSIFIER_MUTANTS))('mutant "%s" fails a case', (_name, mutant) => {
    expect(casesPass(classifyCommand)).toBe(true);
    expect(casesPass(mutant)).toBe(false);
  });

  it('audits the program only', () => {
    expect(programOf('  zpool status tank --secret-arg')).toBe('zpool');
  });
});

const OWNER = 'owner';
const ana: SshPerson = { userId: 'ana', orgIds: ['acme'] };
const owner: SshPerson = { userId: OWNER, orgIds: [] };
let n = 0;
const rule = (subject: SshRule['subject'], effect: SshRule['effect'], level: SshRule['level']): SshRule => ({
  id: `r${String((n += 1))}`,
  subject,
  effect,
  level,
});
const facts = (rules: readonly SshRule[], disabled = false): SshTargetFacts => ({ ownerId: OWNER, disabled, rules });

describe('who may use a target how far', () => {
  it('the owner writes; anyone else needs a grant; DENY wins, for the owner too; disabled is nobody', () => {
    expect(sshLevel(facts([]), owner).level).toBe('write');
    expect(sshLevel(facts([]), ana).level).toBe('none');
    expect(sshLevel(facts([rule({ kind: 'org', id: 'acme' }, 'grant', 'read')]), ana).level).toBe('read');
    expect(sshLevel(facts([rule({ kind: 'everyone' }, 'grant', 'write')]), ana).level).toBe('write');
    const denyWrite = rule({ kind: 'everyone' }, 'deny', 'write');
    expect(sshLevel(facts([rule({ kind: 'user', id: 'ana' }, 'grant', 'write'), denyWrite]), ana).level).toBe('read');
    expect(sshLevel(facts([denyWrite]), owner)).toEqual({ level: 'read', reason: 'denied' });
    expect(sshLevel(facts([rule({ kind: 'user', id: OWNER }, 'deny', 'read')]), owner).level).toBe('none');
    expect(sshLevel(facts([rule({ kind: 'everyone' }, 'grant', 'write')], true), owner)).toEqual({
      level: 'none',
      reason: 'disabled',
    });
  });
});
