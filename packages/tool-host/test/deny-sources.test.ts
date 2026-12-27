/**
 * Deny patterns that say whose they are, and lifting a built-in one (2026-12-21: a machine's owner decides what
 * runs on it; server/features/machines/command-rules.test.ts is the machine side).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_DENY,
  CommandPolicy,
  DEFAULT_DENY_PATTERNS,
  denialMessage,
  denyRules,
} from '../src/policy/commands.ts';

const subsetOfDefaults = fc.subarray([...DEFAULT_DENY_PATTERNS]);

describe('lifting built-in deny patterns', () => {
  it('removes exactly the lifted built-ins; every other built-in and every project or machine pattern stays', () => {
    fc.assert(
      fc.property(subsetOfDefaults, subsetOfDefaults, subsetOfDefaults, (lifted, project, machine) => {
        const policy = new CommandPolicy({ deny: [...BUILT_IN_DENY, ...denyRules(project, 'project')] })
          .withoutBuiltIn(lifted)
          .withDeny(denyRules(machine, 'machine'));
        const expected = [
          ...DEFAULT_DENY_PATTERNS.filter((pattern) => !lifted.includes(pattern)),
          ...project,
          ...machine,
        ];
        expect([...policy.denyPatterns].sort()).toEqual([...expected].sort());
      }),
    );
  });

  it('a lifted pattern no longer refuses; one the project also denies still does, as the project’s', () => {
    const lifted = new CommandPolicy({ deny: BUILT_IN_DENY }).withoutBuiltIn(['mkfs*']);
    expect(lifted.denied('mkfs.vfat -F 32 /dev/sdb1')).toBe(false);
    expect(lifted.denied('dd if=a.iso of=/dev/sdb')).toBe(true);
    const kept = new CommandPolicy({ deny: [...BUILT_IN_DENY, ...denyRules(['mkfs*'], 'project')] }).withoutBuiltIn([
      'mkfs*',
    ]);
    expect(kept.deniedBy('mkfs.ext4 /dev/sdb1')).toMatchObject({ pattern: 'mkfs*', source: 'project' });
  });
});

describe('a refusal says whose pattern it was', () => {
  it.each([
    ['built-in', /built-in deny pattern `mkfs\*`.*not a rule of this machine or project/],
    ['machine', /this machine's own deny pattern `mkfs\*`/],
    ['project', /the project's deny pattern `mkfs\*`/],
  ] as const)('%s', (source, wording) => {
    const policy = new CommandPolicy({ deny: denyRules(['mkfs*'], source) });
    expect(() => {
      policy.check('mkfs.vfat /dev/sdb1');
    }).toThrow(wording);
  });

  it('a plain pattern keeps the old wording', () => {
    expect(denialMessage({ pattern: 'mkfs*', segment: 'mkfs x' })).toBe(
      'the part `mkfs x` matches the deny pattern `mkfs*`',
    );
  });
});
