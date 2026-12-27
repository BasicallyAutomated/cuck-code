/**
 * Accounts phase 5: who has had a machine assigned to them on this device (`STORAGE_KEYS.machinesHeld`, versioned JSON:
 * their person ids, the newest last, at most 20). Someone whose last machine was then unassigned has no Machines tab
 * any more, and its address tells them so instead of "not found" (./account-access.ts › `hadMachines`, the fleet
 * manifest's `nav.notShown`). Storage that is blocked, full or holds anything else reads as nobody.
 */
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import { readVersioned, writeVersioned, type SafeStorage } from '../../../lib/storage.ts';

const VERSION = 1;
/** Enough for the people who share a device; the oldest goes first. */
const MAX_PEOPLE = 20;

const isIds = (data: unknown): data is string[] =>
  Array.isArray(data) && data.every((id): id is string => typeof id === 'string');

const held = (storage: SafeStorage): string[] =>
  readVersioned(STORAGE_KEYS.machinesHeld, { version: VERSION, validate: isIds, fallback: [], storage });

/** Whether the person has had a machine assigned to them on this device. */
export const heldMachinesBefore = (storage: SafeStorage, personId: string): boolean => held(storage).includes(personId);

/** Notes that the person has a machine assigned to them (now the newest). */
export function rememberHeldMachines(storage: SafeStorage, personId: string): void {
  const others = held(storage).filter((id) => id !== personId);
  writeVersioned(STORAGE_KEYS.machinesHeld, VERSION, [...others, personId].slice(-MAX_PEOPLE), storage);
}
