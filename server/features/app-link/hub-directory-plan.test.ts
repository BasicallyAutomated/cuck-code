/**
 * The directory's membership rule (accounts phase 5c, ./hub-directory-plan.ts, ported from the archive's mapper): a
 * person joins the organisations of the businesses listing them with the hub's role, a hub-given role follows the hub,
 * a hub-given membership ends when its business no longer lists them, and a membership made here is never touched.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hubRoleOf, planMemberships, type HubRole } from './hub-directory-plan.ts';

const MAPPINGS = [
  { businessId: 'acme', orgId: 'org-acme' },
  { businessId: 'globex', orgId: 'org-globex' },
  { businessId: 'initech', orgId: 'org-initech' },
];

describe('the directory’s membership plan (accounts phase 5c)', () => {
  it('joins each listed business’s organisation with the hub’s role, and nothing unmapped', () => {
    expect(hubRoleOf(true)).toBe('admin');
    expect(hubRoleOf(false)).toBe('member');
    const plan = planMemberships({
      claimed: [
        { businessId: 'acme', role: 'admin' },
        { businessId: 'globex', role: 'member' },
        { businessId: 'unmapped', role: 'admin' },
      ],
      mappings: MAPPINGS,
      given: [],
      memberOf: [{ orgId: 'org-personal', roleId: 'owner' }],
    });
    expect(plan).toEqual({
      join: [
        { businessId: 'acme', orgId: 'org-acme', role: 'admin' },
        { businessId: 'globex', orgId: 'org-globex', role: 'member' },
      ],
      change: [],
      leave: [],
    });
  });

  it('a hub-given role follows the hub; an owner made here is left alone', () => {
    const plan = planMemberships({
      claimed: [
        { businessId: 'acme', role: 'member' },
        { businessId: 'globex', role: 'admin' },
        { businessId: 'initech', role: 'member' },
      ],
      mappings: MAPPINGS,
      given: [
        { businessId: 'acme', orgId: 'org-acme' },
        { businessId: 'globex', orgId: 'org-globex' },
        { businessId: 'initech', orgId: 'org-initech' },
      ],
      memberOf: [
        { orgId: 'org-acme', roleId: 'admin' },
        { orgId: 'org-globex', roleId: 'member' },
        { orgId: 'org-initech', roleId: 'owner' },
      ],
    });
    expect(plan).toEqual({
      join: [],
      change: [
        { businessId: 'acme', orgId: 'org-acme', role: 'member' },
        { businessId: 'globex', orgId: 'org-globex', role: 'admin' },
      ],
      leave: [],
    });
  });

  it('ends a hub-given membership whose business no longer lists them, or maps elsewhere', () => {
    const plan = planMemberships({
      claimed: [{ businessId: 'globex', role: 'member' }],
      mappings: MAPPINGS,
      given: [
        { businessId: 'acme', orgId: 'org-acme' },
        { businessId: 'globex', orgId: 'org-old' },
      ],
      memberOf: [
        { orgId: 'org-acme', roleId: 'member' },
        { orgId: 'org-old', roleId: 'member' },
      ],
    });
    expect(plan.leave).toEqual([
      { businessId: 'acme', orgId: 'org-acme' },
      { businessId: 'globex', orgId: 'org-old' },
    ]);
    expect(plan.join).toEqual([{ businessId: 'globex', orgId: 'org-globex', role: 'member' }]);
    expect(plan.change).toEqual([]);
  });

  it('never touches a membership made here: no join over it, no role, no leave', () => {
    const plan = planMemberships({
      claimed: [{ businessId: 'acme', role: 'admin' }],
      mappings: MAPPINGS,
      given: [],
      memberOf: [
        { orgId: 'org-acme', roleId: 'guest' },
        { orgId: 'org-globex', roleId: 'member' },
      ],
    });
    expect(plan).toEqual({ join: [], change: [], leave: [] });
  });

  it('property: joins only mapped, listed organisations they are not in; touches only what the hub gave', () => {
    const roles = fc.constantFrom<HubRole>('admin', 'member');
    const businessIds = fc.constantFrom('acme', 'globex', 'initech', 'unmapped');
    const orgIds = fc.constantFrom('org-acme', 'org-globex', 'org-initech', 'org-old', 'org-manual');
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.record({ businessId: businessIds, role: roles }), { selector: (c) => c.businessId }),
        fc.uniqueArray(fc.record({ businessId: businessIds, orgId: orgIds }), { selector: (g) => g.orgId }),
        fc.uniqueArray(fc.record({ orgId: orgIds, roleId: fc.constantFrom('owner', 'admin', 'member', 'guest') }), {
          selector: (m) => m.orgId,
        }),
        (claimed, given, memberOf) => {
          const plan = planMemberships({ claimed, mappings: MAPPINGS, given, memberOf });
          const held = new Set<string>(memberOf.map((m) => m.orgId));
          const givenOrgs = new Set<string>(given.map((g) => g.orgId));
          const mapped = new Map<string, string>(MAPPINGS.map((m) => [m.businessId, m.orgId]));
          const listed = new Map<string, HubRole>(claimed.map((c) => [c.businessId, c.role]));
          const ownerOf = new Set<string>(memberOf.filter((m) => m.roleId === 'owner').map((m) => m.orgId));
          return (
            plan.join.every(
              (j) => !held.has(j.orgId) && mapped.get(j.businessId) === j.orgId && listed.get(j.businessId) === j.role,
            ) &&
            plan.change.every(
              (c) => givenOrgs.has(c.orgId) && !ownerOf.has(c.orgId) && listed.get(c.businessId) === c.role,
            ) &&
            plan.leave.every((l) => givenOrgs.has(l.orgId)) &&
            // A membership made here (held, never given) is in no list.
            [...plan.change, ...plan.leave].every((m) => givenOrgs.has(m.orgId))
          );
        },
      ),
      { numRuns: 500 },
    );
  });
});
