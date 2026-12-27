/**
 * The signed-in person's organisations and the one this device acts in (`GET /v1/organizations/mine`, accounts phase
 * 2d/2e): the account menu's switcher (./AccountControl.tsx) and the settings sections that depend on where the person
 * is read it. One query for the app's life (choosing another organisation reloads the app); off where accounts are off
 * (./account-choice.ts › ACCOUNTS_ON): no request.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { MyOrganization, MyOrganizationList } from '../../../api/contract/index.ts';
import { useServices } from '../../services.ts';
import { ACCOUNTS_ON } from './account-choice.ts';

export const MY_ORGANIZATIONS_QUERY_KEY = ['organizations', 'mine'] as const;

export function useMyOrganizations(): UseQueryResult<MyOrganizationList> {
  const { api } = useServices();
  return useQuery({
    queryKey: MY_ORGANIZATIONS_QUERY_KEY,
    queryFn: ({ signal }) => api.listMyOrganizations({ signal }),
    enabled: ACCOUNTS_ON,
  });
}

/** The organisation `list` says this device acts in, or null (none answered yet, or none matches). */
export function currentOrganizationOf(list: MyOrganizationList | undefined): MyOrganization | null {
  const currentId = list?.currentId ?? null;
  if (list === undefined || currentId === null) return null;
  return list.organizations.find((organization) => organization.id === currentId) ?? null;
}
