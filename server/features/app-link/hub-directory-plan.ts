/**
 * The directory's membership rule (accounts phase 5c), pure so it is tested on its own (./hub-directory-plan.test.ts).
 * Ported from the archive's mapper (0812585c1 server/features/hub-link/mapper.ts › planMemberships), with the role the
 * hub now gives:
 *
 *  - a person joins the organisation of each business the hub lists them in, and only that one: never an organisation
 *    of another business or of another hub (`mappings` are one link's);
 *  - a membership the hub gave is taken back when the business no longer lists them, or no longer maps to that
 *    organisation;
 *  - a membership the hub gave keeps the hub's role: `admin` for a person it marks `manage`, else `member`; an owner
 *    (made so by hand here) is never changed by it;
 *  - a membership made here (`memberOf` without a `given` row) is never touched: no join over it, no role, no leave.
 */

/** The role the hub gives in a business's organisation. */
export type HubRole = 'admin' | 'member';

export const hubRoleOf = (manage: boolean): HubRole => (manage ? 'admin' : 'member');

export interface BusinessMapping {
  readonly businessId: string;
  readonly orgId: string;
}

export interface HubMembership {
  readonly businessId: string;
  readonly orgId: string;
}

export interface ClaimedBusiness {
  readonly businessId: string;
  readonly role: HubRole;
}

export interface CurrentMembership {
  readonly orgId: string;
  readonly roleId: string;
}

export interface MembershipPlan {
  /** Organisations to join, each for the business it is mapped to, with the hub's role. */
  readonly join: readonly (HubMembership & { readonly role: HubRole })[];
  /** Hub-given memberships whose role is no longer the hub's. */
  readonly change: readonly (HubMembership & { readonly role: HubRole })[];
  /** Hub-given memberships to take back. */
  readonly leave: readonly HubMembership[];
}

/**
 * What one person's memberships become. `claimed`: the businesses the hub lists them in now, with its role;
 * `mappings`: this link's businesses and their organisations; `given`: the memberships this link gave them before;
 * `memberOf`: every membership they hold now (any organisation, any origin).
 */
export function planMemberships(input: {
  readonly claimed: readonly ClaimedBusiness[];
  readonly mappings: readonly BusinessMapping[];
  readonly given: readonly HubMembership[];
  readonly memberOf: readonly CurrentMembership[];
}): MembershipPlan {
  const claimed = new Map(input.claimed.map((business) => [business.businessId, business.role]));
  const mappedOrg = new Map(input.mappings.map((mapping) => [mapping.businessId, mapping.orgId]));
  const roleIn = new Map(input.memberOf.map((membership) => [membership.orgId, membership.roleId]));
  const leave = input.given.filter(
    (membership) => !claimed.has(membership.businessId) || mappedOrg.get(membership.businessId) !== membership.orgId,
  );
  const leaving = new Set(leave.map((membership) => membership.orgId));
  const change: (HubMembership & { readonly role: HubRole })[] = [];
  for (const membership of input.given) {
    const role = claimed.get(membership.businessId);
    const now = roleIn.get(membership.orgId);
    if (role === undefined || leaving.has(membership.orgId) || now === undefined || now === 'owner') continue;
    if (now !== role) change.push({ ...membership, role });
  }
  const join: (HubMembership & { readonly role: HubRole })[] = [];
  for (const [businessId, role] of claimed) {
    const orgId = mappedOrg.get(businessId);
    if (orgId === undefined || roleIn.has(orgId)) continue;
    join.push({ businessId, orgId, role });
  }
  return { join, change, leave };
}
