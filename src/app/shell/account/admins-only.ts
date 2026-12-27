/**
 * What only this app's admins are offered (2026-12-04, decision 4): the Settings sections that run this machine
 * (its network, its link to a hub, its workers and swarm, its local folders, its updates, the MCP servers and
 * governance), and the Machines tab's admin parts (the fleet board, adding a machine, a machine's access and controls).
 * Chat, Code, Agents, Approvals, Attention, the Lab and Spending stay everyone's. The Machines tab itself is also the
 * people's with machines assigned to them (accounts phase 5, 2026-12-06: `adminsOrMachineHolders`), listing only
 * theirs.
 *
 * A `shown` for a feature's nav entry (FeatureNav, src/app/features/manifest.ts) or a settings section. Where this
 * build has people (capability `code.localMode`), this app's admins only, and nobody while who is asking is unknown
 * (loading, failed, signed out); where it has none, everyone: the one person runs everything, as before accounts. The
 * engine still checks every request. Light on purpose (config, types and constants only): manifests in the entry chunk,
 * and the projects that read them, name it.
 */
import type { QueryClient } from '@tanstack/react-query';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { MachinesData, SessionUser } from '../../../api/contract/index.ts';
import type { AccountAccess } from './account-access-types.ts';

export const adminsOnly = (access: AccountAccess): boolean =>
  !(CAPABILITIES.code.enabled && CAPABILITIES.code.localMode) || access.appAdmin;

/** The Machines tab's `shown` (accounts phase 5): this app's admins, and anyone with a machine assigned to them. */
export const adminsOrMachineHolders = (access: AccountAccess): boolean =>
  adminsOnly(access) || access.hasMachines === true;

/** The session's person's cache key (./local-person.ts asks for it; onboarding and the welcome fill it). */
export const LOCAL_PERSON_QUERY_KEY = ['local-person'] as const;

/** GET /v1/machines' cache key: the Machines page's list and the shell's "has machines" read are one entry. */
export const MACHINES_QUERY_KEY = ['machines'] as const;

/**
 * Whether GET /v1/machines names a machine assigned to the person: one besides the machine the app runs on, which the
 * engine lists to everyone (Sandbox at most for anyone but an admin) and is nobody's assignment.
 */
export const holdsMachines = (data: MachinesData): boolean => data.machines.some((machine) => !machine.isHubHost);

/**
 * Whether the person the cache last answered is offered what only admins are, for code outside React (a manifest's
 * `prefetch`): nobody while it is unknown, everyone where the build has no people.
 */
export function askerIsAdmin(queryClient: QueryClient): boolean {
  const person = queryClient.getQueryData<SessionUser | null>(LOCAL_PERSON_QUERY_KEY);
  return adminsOnly({ signedIn: person != null, appAdmin: person?.admin === true, manages: null });
}
