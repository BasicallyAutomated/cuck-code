/**
 * The Machines page's URL, dependency-free (the manifest's deep link builds paths with it, and the manifest is part of
 * the entry chunk): `/fleet` lists every machine (the first one's details beside the list on wide screens), and
 * `/fleet/<machineId>` opens one machine (beside the list, or alone with Back on a phone). An id the list does not
 * hold (revoked, or an old link) goes back to `/fleet`.
 */
import { paths } from '../../app/route-paths.ts';

export const MACHINE_PARAM = 'machineId';

/** The list. */
export const machinesPath = (): string => paths.route('fleet');

/** One machine, open beside the list (a deep link, a notification, a row of the list). */
export const machinePath = (machineId: string): string => paths.item('fleet', machineId);
