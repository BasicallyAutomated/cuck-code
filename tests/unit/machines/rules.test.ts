/**
 * Machine rules and the three levels (A3.2): the cases, then every MUTANT (a resolver wrong in one specific way)
 * must fail at least one case, or the cases prove nothing.
 */
import { describe, expect, it } from 'vitest';
import {
  effectiveLevel,
  type MachineFacts,
  type MachineRule,
  type Person,
  type Resolution,
} from '../../../server/features/machines/rules.ts';

const OWNER = 'owner';
const ana: Person = { userId: 'ana', orgIds: ['acme'] };
const bo: Person = { userId: 'bo', orgIds: [] };
const owner: Person = { userId: OWNER, orgIds: ['acme'] };

let n = 0;
const rule = (
  subject: MachineRule['subject'],
  effect: MachineRule['effect'],
  level: MachineRule['level'],
): MachineRule => {
  n += 1;
  return { id: `r${String(n)}`, subject, effect, level };
};
const machine = (rules: readonly MachineRule[] = [], extra: Partial<MachineFacts> = {}): MachineFacts => ({
  ownerId: OWNER,
  workerEnabled: true,
  revoked: false,
  isHubHost: false,
  rules,
  ...extra,
});

type Resolver = (machine: MachineFacts, person: Person) => Resolution;

const CASES: readonly {
  readonly name: string;
  readonly machine: MachineFacts;
  readonly person: Person;
  readonly level: string;
}[] = [
  { name: 'the owner holds full', machine: machine(), person: owner, level: 'full' },
  { name: 'anyone else holds nothing without a rule', machine: machine(), person: ana, level: 'none' },
  {
    name: 'off: nobody, the owner included',
    machine: machine([], { workerEnabled: false }),
    person: owner,
    level: 'none',
  },
  {
    name: 'revoked: nobody',
    machine: machine([rule({ kind: 'everyone' }, 'grant', 'full')], { revoked: true }),
    person: ana,
    level: 'none',
  },
  {
    name: 'tagged kiosk: nobody, the owner included, whatever the rules say',
    machine: machine([rule({ kind: 'everyone' }, 'grant', 'full')], { tags: ['lab', 'kiosk'] }),
    person: owner,
    level: 'none',
  },
  {
    name: 'a tag that is not kiosk changes nothing',
    machine: machine([], { tags: ['production', 'lab'] }),
    person: owner,
    level: 'full',
  },
  {
    name: 'a person grant',
    machine: machine([rule({ kind: 'user', id: 'ana' }, 'grant', 'direct')]),
    person: ana,
    level: 'direct',
  },
  {
    name: 'a person grant is that person only',
    machine: machine([rule({ kind: 'user', id: 'ana' }, 'grant', 'direct')]),
    person: bo,
    level: 'none',
  },
  {
    name: 'an org grant reaches its members',
    machine: machine([rule({ kind: 'org', id: 'acme' }, 'grant', 'sandbox')]),
    person: ana,
    level: 'sandbox',
  },
  {
    name: 'an org grant skips non-members',
    machine: machine([rule({ kind: 'org', id: 'acme' }, 'grant', 'sandbox')]),
    person: bo,
    level: 'none',
  },
  {
    name: 'the highest grant wins among grants',
    machine: machine([
      rule({ kind: 'everyone' }, 'grant', 'sandbox'),
      rule({ kind: 'user', id: 'ana' }, 'grant', 'full'),
    ]),
    person: ana,
    level: 'full',
  },
  {
    name: 'a deny at direct caps a full grant at sandbox',
    machine: machine([
      rule({ kind: 'user', id: 'ana' }, 'grant', 'full'),
      rule({ kind: 'org', id: 'acme' }, 'deny', 'direct'),
    ]),
    person: ana,
    level: 'sandbox',
  },
  {
    name: 'a deny wins over a later, more specific grant',
    machine: machine([
      rule({ kind: 'everyone' }, 'deny', 'sandbox'),
      rule({ kind: 'user', id: 'ana' }, 'grant', 'full'),
    ]),
    person: ana,
    level: 'none',
  },
  {
    name: 'a deny binds the owner too',
    machine: machine([rule({ kind: 'everyone' }, 'deny', 'full')]),
    person: owner,
    level: 'direct',
  },
  {
    name: 'the hub host is capped at sandbox for its owner',
    machine: machine([], { isHubHost: true }),
    person: owner,
    level: 'sandbox',
  },
  {
    name: 'the hub host is capped at sandbox for a full grant',
    machine: machine([rule({ kind: 'everyone' }, 'grant', 'full')], { isHubHost: true }),
    person: ana,
    level: 'sandbox',
  },
  {
    name: 'a deny below the hub cap still applies there',
    machine: machine([rule({ kind: 'everyone' }, 'deny', 'sandbox')], { isHubHost: true }),
    person: owner,
    level: 'none',
  },
];

const failures = (resolve: Resolver): readonly string[] =>
  CASES.filter((c) => resolve(c.machine, c.person).level !== c.level).map((c) => c.name);

describe('machine rules and the three levels', () => {
  it.each(CASES)('$name', (c) => {
    expect(effectiveLevel(c.machine, c.person).level).toBe(c.level);
  });

  const withoutRule =
    (filter: (rule: MachineRule) => boolean): Resolver =>
    (m, p) =>
      effectiveLevel({ ...m, rules: m.rules.filter(filter) }, p);
  const MUTANTS: Readonly<Record<string, Resolver>> = {
    'deny ignored': withoutRule((r) => r.effect !== 'deny'),
    'org rules ignored': withoutRule((r) => r.subject.kind !== 'org'),
    'off ignored': (m, p) => effectiveLevel({ ...m, workerEnabled: true }, p),
    'revoke ignored': (m, p) => effectiveLevel({ ...m, revoked: false }, p),
    'kiosk tag ignored': (m, p) => effectiveLevel({ ...m, tags: [] }, p),
    'hub cap removed': (m, p) => effectiveLevel({ ...m, isHubHost: false }, p),
    'owner exempt from deny': (m, p) =>
      p.userId === m.ownerId
        ? effectiveLevel({ ...m, rules: m.rules.filter((r) => r.effect !== 'deny') }, p)
        : effectiveLevel(m, p),
    'person rules match everyone': (m, p) =>
      effectiveLevel(
        { ...m, rules: m.rules.map((r) => (r.subject.kind === 'user' ? { ...r, subject: { kind: 'everyone' } } : r)) },
        p,
      ),
    'deny removes only its own level': (m, p) => {
      const base = effectiveLevel({ ...m, rules: m.rules.filter((r) => r.effect !== 'deny') }, p);
      const denied = m.rules.some((r) => r.effect === 'deny' && r.level === base.level);
      return denied ? { level: 'none', reason: 'denied' } : base;
    },
  };

  it.each(Object.keys(MUTANTS))('catches the mutant: %s', (name) => {
    const mutant = MUTANTS[name];
    if (mutant === undefined) throw new Error(name);
    expect(failures(mutant).length).toBeGreaterThan(0);
  });
});
