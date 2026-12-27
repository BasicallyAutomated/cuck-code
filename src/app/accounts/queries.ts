/**
 * The accounts sections' data (accounts phase 2f): the people of this app (`listPeople`: this app's admins, and the
 * managers of a shared organization who pick from it), the members of an organization, and how the person asking signs
 * in (`getMySignInMethods`, accounts phase 4a). Every change answers what
 * it changed (a person, or the members it leaves), which goes straight into the cache, so a list never flickers
 * through a refetch after a change of one's own.
 */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  BuiltInRoleId,
  DirectoryPerson,
  DirectoryPersonList,
  OrganizationMemberList,
  SignInMethods,
} from '../../api/contract/index.ts';
import type { useCopy } from '../../copy/index.ts';
import { useServices } from '../services.ts';

export const PEOPLE_QUERY_KEY = ['directory', 'people'] as const;

export const SIGN_IN_METHODS_QUERY_KEY = ['directory', 'me', 'sign-in-methods'] as const;

export const membersQueryKey = (organizationId: string) => ['organizations', organizationId, 'members'] as const;

/** A person's machines (accounts phase 5); the Machines page reads them again after an assignment changes. */
export const PERSON_MACHINES_QUERY_KEY = ['person-machines'] as const;
export const personMachinesQueryKey = (userId: string) => [...PERSON_MACHINES_QUERY_KEY, userId] as const;

/** The fixed roles of an organization, in the order they are offered. */
export const ROLES: readonly BuiltInRoleId[] = ['owner', 'admin', 'member', 'guest'];

/** A role's name. */
export const roleName = (t: ReturnType<typeof useCopy>, roleId: BuiltInRoleId) => t(`accounts.roles.${roleId}`);

/** The people of this app (only fetched while `enabled`: the add-members dialog asks once it opens). */
export function usePeople(enabled = true) {
  const { api } = useServices();
  return useQuery({
    queryKey: PEOPLE_QUERY_KEY,
    queryFn: ({ signal }) => api.listPeople({ signal }),
    enabled,
  });
}

/** Puts a person the engine answered into the cached list (a new one at its end). */
export function keepPerson(queryClient: QueryClient, person: DirectoryPerson): void {
  queryClient.setQueryData<DirectoryPersonList>(PEOPLE_QUERY_KEY, (list) => {
    if (list === undefined) return list;
    const known = list.people.some((each) => each.id === person.id);
    return {
      people: known ? list.people.map((each) => (each.id === person.id ? person : each)) : [...list.people, person],
    };
  });
}

/** The machines assigned to a person (GET /v1/machines/people/:userId, this app's admins only): asked while `enabled`. */
export function usePersonMachines(userId: string, enabled = true) {
  const { api } = useServices();
  return useQuery({
    queryKey: personMachinesQueryKey(userId),
    queryFn: ({ signal }) => api.listPersonMachines(userId, { signal }),
    enabled,
  });
}

/** An organization's members. */
export function useMembers(organizationId: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: membersQueryKey(organizationId),
    queryFn: ({ signal }) => api.listOrganizationMembers(organizationId, { signal }),
  });
}

/** Keeps the members a change answered. */
export function useKeepMembers(organizationId: string): (list: OrganizationMemberList) => void {
  const queryClient = useQueryClient();
  return (list) => {
    queryClient.setQueryData(membersQueryKey(organizationId), list);
  };
}

/** How the person asking signs in: a password or not, and each AutoHUB they are linked on. */
export function useSignInMethods() {
  const { api } = useServices();
  return useQuery({
    queryKey: SIGN_IN_METHODS_QUERY_KEY,
    queryFn: ({ signal }) => api.getMySignInMethods({ signal }),
  });
}

/** Keeps the methods a change answered (an unlink), or what a change made true (a first password). */
export function keepSignInMethods(
  queryClient: QueryClient,
  next: SignInMethods | ((methods: SignInMethods) => SignInMethods),
): void {
  queryClient.setQueryData<SignInMethods>(SIGN_IN_METHODS_QUERY_KEY, (methods) =>
    typeof next === 'function' ? (methods === undefined ? methods : next(methods)) : next,
  );
}

/** The one way in left: no password and a single AutoHUB link (the engine's rule, checked again there). */
export const isLastWayIn = (methods: SignInMethods): boolean => !methods.password && methods.autohub.length <= 1;
