/**
 * Who is looking at the projects home (accounts phase 3c): what the cards' owner chips need (./owner-chip.ts) and
 * where a new project lands. Read from the session's person, their organisations and the one the device acts in
 * (src/app/shell/account): one cached answer each, shared with the account menu. Unknown while they load.
 */
import { useMemo } from 'react';
import type { MyOrganization } from '../../../../api/contract/index.ts';
import { useAccountAccess } from '../../../../app/shell/account/account-access.ts';
import { useLocalPerson } from '../../../../app/shell/account/local-person.ts';
import { currentOrganizationOf, useMyOrganizations } from '../../../../app/shell/account/my-organizations.ts';
import type { ChipViewer } from './owner-chip.ts';

/** The viewer the owner chips are drawn for. */
export function useChipViewer(): ChipViewer {
  const person = useLocalPerson();
  const organizations = useMyOrganizations();
  const { appAdmin } = useAccountAccess();
  return useMemo(() => {
    const list = organizations.data;
    const current = currentOrganizationOf(list);
    return {
      personId: person.data?.id ?? null,
      personalOrgId: list?.organizations.find((one) => one.personal)?.id ?? null,
      currentOrgId: current === null || current.personal ? null : current.id,
      appAdmin,
    };
  }, [person.data, organizations.data, appAdmin]);
}

/**
 * Where the device acts (2026-12-04): its Personal view (a new project is personal), a shared organisation (a
 * new project is the organisation's or personal, the person's choice), or unknown (the organisations are loading,
 * failed, or this build has none: a new project goes where the engine puts it).
 */
export type CurrentPlace =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'personal' }
  | { readonly kind: 'organization'; readonly organization: MyOrganization };

export function useCurrentPlace(): CurrentPlace {
  const organizations = useMyOrganizations();
  return useMemo(() => {
    const current = currentOrganizationOf(organizations.data);
    if (current === null) return { kind: 'unknown' };
    return current.personal ? { kind: 'personal' } : { kind: 'organization', organization: current };
  }, [organizations.data]);
}
