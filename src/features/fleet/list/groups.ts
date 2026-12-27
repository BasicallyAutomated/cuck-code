/**
 * The Machines list's groups (accounts phase 5, 2026-12-06): the AutoHUB
 * agents under the deployment that offers them (its link, named by what the hub calls itself, MachineHubView.linkId and
 * hubName, 5c), then under the business its directory names (businessName; none: "No business"); every other machine
 * (this one, paired workers, SSH machines) under "This {appName}". And the business organisation's view: acting in an
 * organisation a hub's directory made (MyOrganization.hub), an admin's list holds only that deployment's agents.
 *
 * Pure: no React, no copy. The list and the tests share it.
 */
import type { MachineDevice } from '../../../api/contract/index.ts';
import type { MachineRow } from './merge.ts';

/** Where an AutoHUB agent stands: the deployment offering it and the business it is in (null: none named). */
export interface HubPlace {
  /** The paired hub's link; empty from an older server that does not say. */
  readonly linkId: string;
  /** What that hub calls itself; null when unknown. */
  readonly hubName: string | null;
  readonly businessName: string | null;
}

/** A row's place at its hub, or null for a machine of this app's own (no AutoHUB agent). */
export function placeOf(row: MachineRow): HubPlace | null {
  const hub = row.entry?.hub;
  if (hub === undefined) return null;
  return { linkId: hub.linkId ?? '', hubName: hub.hubName ?? null, businessName: hub.businessName ?? null };
}

/** A group a top-level item of the list starts or continues: this app's own, a deployment, a business in it. */
export interface GroupStart {
  /** The item starts a deployment's group (or this app's): its heading's words come from `place` (null: this app). */
  readonly deployment: boolean;
  /** The item starts a business's group inside its deployment (only where the deployment names a business). */
  readonly business: boolean;
}

/** One top-level item of the list, with its place (a machine's: its first agent connection's, in the list's order). */
export interface Placed<T> {
  readonly item: T;
  readonly place: HubPlace | null;
}

const byName = (a: string | null, b: string | null): number =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b);

/** Whether two places are in one deployment (this app's own, or the same hub's link). */
const sameDeployment = (a: HubPlace | null, b: HubPlace | null): boolean =>
  a === null || b === null ? a === b : a.linkId === b.linkId;

/** The group order: this app's own first, then deployments by name (then link), then businesses by name, none last. */
function compareGroups(a: HubPlace | null, b: HubPlace | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  return byName(a.hubName, b.hubName) || a.linkId.localeCompare(b.linkId) || byName(a.businessName, b.businessName);
}

/**
 * The items in group order (each group keeping the list's own order), each with the headings it starts. Null when no
 * item is an AutoHUB agent: the list is one group and shows no heading (as before).
 */
export function grouped<T>(items: readonly Placed<T>[]): readonly (Placed<T> & GroupStart)[] | null {
  if (items.every((placed) => placed.place === null)) return null;
  const ordered = items
    .map((placed, index) => ({ placed, index }))
    .sort((a, b) => compareGroups(a.placed.place, b.placed.place) || a.index - b.index)
    .map(({ placed }) => placed);
  // A deployment shows business headings only when its directory names a business for one of its agents.
  const named = new Set(
    ordered.flatMap(({ place }) => (typeof place?.businessName === 'string' ? [place.linkId] : [])),
  );
  return ordered.map((placed, index) => {
    const previous = index === 0 ? undefined : ordered[index - 1]?.place;
    const { place } = placed;
    const deployment = previous === undefined || !sameDeployment(previous, place);
    const business =
      place !== null && named.has(place.linkId) && (deployment || previous?.businessName !== place.businessName);
    return { ...placed, deployment, business };
  });
}

/**
 * The place of a machine (device): its first agent connection's, itself and what runs on it, in the rows' order. So
 * the list never splits a machine across groups: what runs beside an agent on it stays with it.
 */
export function devicePlace(
  device: MachineDevice,
  devices: readonly MachineDevice[],
  rows: readonly MachineRow[],
): HubPlace | null {
  const seen = new Set<string>();
  const ids = (one: MachineDevice): string[] => {
    if (seen.has(one.id) || seen.size > 64) return [];
    seen.add(one.id);
    return [one.id, ...devices.filter((other) => other.runsOn === one.id).flatMap(ids)];
  };
  const tree = new Set(ids(device));
  for (const row of rows) {
    const deviceId = row.entry?.deviceId;
    const place = deviceId !== undefined && tree.has(deviceId) ? placeOf(row) : null;
    if (place !== null) return place;
  }
  return null;
}

/**
 * A business organisation's view (an admin acting in an organisation a hub's directory made): only that deployment's
 * agents, and only the machines (devices) holding one of them, with what they run on (so nesting stays).
 */
export function inDeployment(
  linkId: string,
  rows: readonly MachineRow[],
  devices: readonly MachineDevice[],
): { readonly rows: readonly MachineRow[]; readonly devices: readonly MachineDevice[] } {
  const kept = rows.filter((row) => placeOf(row)?.linkId === linkId);
  const holding = new Set(kept.flatMap((row) => (row.entry?.deviceId === undefined ? [] : [row.entry.deviceId])));
  // Each holding machine and the machines it runs on.
  const keep = new Set<string>();
  for (const id of holding) {
    let at: string | null = id;
    while (at !== null && !keep.has(at) && keep.size <= devices.length) {
      keep.add(at);
      const here: string = at;
      at = devices.find((device) => device.id === here)?.runsOn ?? null;
    }
  }
  return { rows: kept, devices: devices.filter((device) => keep.has(device.id)) };
}
