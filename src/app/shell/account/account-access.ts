/**
 * What the signed-in person may look after here (accounts phase 2f, capability `code.localMode`), for the settings
 * sections that only some people see (a section's `shown`, src/app/features/manifest.ts): People for this app's
 * admins, Organization for whoever runs the organization this device acts in (and this app's admins), Sign-in
 * methods (their password and AutoHUB links) for anyone signed in as a person.
 *
 * Admin-ness is the session's (`SessionUser.admin`, answered by the engine with the person: server/features/auth/
 * local.ts › localSession), not a probe of an admin-only endpoint: one answer the app already asks for, and the
 * directory's list answers organisation owners too, so its success would not say "admin". The organisation part is
 * `listMyOrganizations` (./my-organizations.ts): the one the request resolved to and the person's role in it. Every
 * request is still checked by the engine; this only decides what is offered. Unknown (loading, failed): nothing.
 *
 * Accounts phase 5 (2026-12-06): someone who is not an admin but has machines assigned to them is offered the
 * Machines tab with only theirs (`hasMachines`). Whether they have any is GET /v1/machines, which the engine answers
 * with only their machines (and the one the app runs on): asked only of a signed-in person who is not an admin, in the
 * Machines page's own cache entry (./admins-only.ts › MACHINES_QUERY_KEY), so the page opens on it. Nothing is added
 * to the session's answer. Someone it answers none for who had a machine on this device before (./machines-held.ts,
 * noted while they hold one) is `hadMachines`: the page's address tells them they have none now.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { asSafeStorage } from '../../../platform/index.ts';
import type { MyOrganizationList } from '../../../api/contract/index.ts';
import { useServices } from '../../services.ts';
import type { AccountAccess } from './account-access-types.ts';
import { holdsMachines, MACHINES_QUERY_KEY } from './admins-only.ts';
import { ACCOUNTS_ON } from './account-choice.ts';
import { useLocalPerson, type LocalPerson } from './local-person.ts';
import { heldMachinesBefore, rememberHeldMachines } from './machines-held.ts';
import { currentOrganizationOf, useMyOrganizations } from './my-organizations.ts';

export type { AccountAccess };

export const NO_ACCOUNT_ACCESS: AccountAccess = { signedIn: false, appAdmin: false, manages: null };

/**
 * The access the session's person, their organizations and (someone who is not an admin) whether machines are assigned
 * to them, or none now after some before, give (pure: the hook below and tests use it).
 */
export function accountAccessOf(
  person: LocalPerson | null | undefined,
  organizations: MyOrganizationList | undefined,
  machines = false,
  hadMachines = false,
): AccountAccess {
  if (person === null || person === undefined) return NO_ACCOUNT_ACCESS;
  const appAdmin = person.admin === true;
  const current = currentOrganizationOf(organizations);
  const runs = current !== null && (current.roleId === 'owner' || current.roleId === 'admin');
  const manages = current !== null && !current.personal && (runs || appAdmin) ? current : null;
  return {
    signedIn: true,
    appAdmin,
    manages,
    ...(!appAdmin && machines ? { hasMachines: true } : {}),
    ...(!appAdmin && !machines && hadMachines ? { hadMachines: true } : {}),
  };
}

/** How long the shell keeps its answer to "has machines" before asking again (on focus, or a page that reads it). */
const HOLDS_STALE_MS = 60_000;

/**
 * Whether machines are assigned to the person (GET /v1/machines): asked only of a signed-in person who is not an
 * admin, so an admin's start makes no request for it. `pending`: asked and not answered yet. `had`: it answered none,
 * and this device noted one for them before (./machines-held.ts, written while they hold one).
 */
function useHoldsMachines(person: LocalPerson | null | undefined) {
  const { api, platform } = useServices();
  const asked = person != null && person.admin !== true;
  const query = useQuery({
    queryKey: MACHINES_QUERY_KEY,
    queryFn: ({ signal }) => api.listMachines({ signal }),
    enabled: asked,
    select: holdsMachines,
    staleTime: HOLDS_STALE_MS,
  });
  const holds = query.data === true;
  const none = query.data === false;
  const personId = asked ? person.id : null;
  useEffect(() => {
    if (holds && personId !== null) rememberHeldMachines(asSafeStorage(platform.storage), personId);
  }, [holds, personId, platform.storage]);
  const had = useMemo(
    () => none && personId !== null && heldMachinesBefore(asSafeStorage(platform.storage), personId),
    [none, personId, platform.storage],
  );
  return { holds, had, pending: asked && query.isPending };
}

function useLiveAccountAccess(): AccountAccess {
  const person = useLocalPerson();
  const organizations = useMyOrganizations();
  const { holds, had } = useHoldsMachines(person.data);
  return useMemo(
    () => accountAccessOf(person.data, organizations.data, holds, had),
    [person.data, organizations.data, holds, had],
  );
}

const useNoAccountAccess = (): AccountAccess => NO_ACCOUNT_ACCESS;

/** The signed-in person's access, kept the same object while nothing changed; nothing where accounts are off. */
export const useAccountAccess: () => AccountAccess = ACCOUNTS_ON ? useLiveAccountAccess : useNoAccountAccess;

/**
 * The access, and whether it is known yet: false while the session's person is still on its way (a failed answer is
 * known: nothing). Admin-ness is the person's alone; the organisations only ever add an organisation's manager to
 * what is offered, so they are not waited for. For someone who is not an admin, whether machines are assigned to them
 * is waited for too (it decides the Machines page; a failed answer is known: none). What decides between a page and
 * the not-found page waits for it (src/app/shell/AppShell.tsx › PageGate), so an admin never sees "not found" flash
 * by, nor someone with machines; where accounts are off it is known at once.
 */
export interface AccountAccessState {
  readonly access: AccountAccess;
  readonly known: boolean;
}

function useLiveAccountAccessState(): AccountAccessState {
  const access = useLiveAccountAccess();
  const person = useLocalPerson();
  const machines = useHoldsMachines(person.data);
  const known = !person.isPending && !machines.pending;
  return useMemo(() => ({ access, known }), [access, known]);
}

const KNOWN_NO_ACCESS: AccountAccessState = { access: NO_ACCOUNT_ACCESS, known: true };
const useNoAccountAccessState = (): AccountAccessState => KNOWN_NO_ACCESS;

export const useAccountAccessState: () => AccountAccessState = ACCOUNTS_ON
  ? useLiveAccountAccessState
  : useNoAccountAccessState;
