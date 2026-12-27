/**
 * The level an AutoHUB agent's machine starts at, and when the hub may move it (2026-11-23: every agent usable
 * as a worker; security only where it adds no setup step and removes no ability). Local mode's level IS the
 * machine's ceiling (./rules.ts `localLevel`), so these rules decide what the ceiling column holds:
 *
 *  - A NEW agent machine (an offered agent's row, this app's own host's included, or a built-in worker's row made by
 *    its hub pairing) starts at Sandbox when it places sandboxes. One that places none (the built-in worker announces
 *    `sandboxes: false` until Cuck Code A5.36; an offer that does not say counts as none) would take NO lease at
 *    Sandbox, so it starts at the level the hub allows this app on it (the offer's `maxLevel`). Without an offer to
 *    say, it stays at Sandbox. A start above Sandbox is recorded as the hub's (`machine.ceiling.hub`).
 *  - A level a person set (a `machine.ceiling` event, written only by `MachinesService.setCeiling`) is never moved
 *    by the hub, up or down. The person's LATEST choice is the level: a machine sitting below it was lowered by a
 *    pairing before these rules (the Workstation, 2026-11-23), and goes back to it.
 *  - A level nobody set follows the hub: up to its allowed level on a machine that places no sandboxes, and back down
 *    to Sandbox once the machine says it places them (A5.36) or the hub allows less, but only off a level the hub
 *    chose (its latest `machine.ceiling.hub` landed on it). That takes away no ability: Sandbox works on a machine
 *    that places sandboxes.
 *
 * The hub still caps every agent at every lease (`MachinesService` `#resolve`, `hub_limit`), whatever the ceiling.
 */
import { logEvent, type MachineRecord, type MachinesDb } from './repo.ts';
import { rank, type EffectiveLevel } from './rules.ts';

/** The ceiling a machine starts at when it places sandboxes, or nothing tells what the hub allows. */
export const HUB_FIRST_CEILING: EffectiveLevel = 'sandbox';

/** The event `MachinesService.setCeiling` writes: a person chose this machine's level. */
export const PERSON_LEVEL_EVENT = 'machine.ceiling';

/** The event these rules write: the hub chose this machine's level. */
export const HUB_LEVEL_EVENT = 'machine.ceiling.hub';

const asLevel = (value: unknown): EffectiveLevel | null =>
  value === 'sandbox' || value === 'direct' || value === 'full' || value === 'none' ? value : null;

/** The level a new agent machine starts at (`hubMax`: the offer's `maxLevel`, null when no offer says). */
export function startingCeiling(sandboxes: boolean, hubMax: EffectiveLevel | null): EffectiveLevel {
  if (sandboxes || hubMax === null || rank(hubMax) <= rank(HUB_FIRST_CEILING)) return HUB_FIRST_CEILING;
  return hubMax;
}

/** The latest event of `action` on a machine, with the level it landed on (null `to`: it does not say). */
async function latestLevelEvent(
  db: MachinesDb,
  machineId: string,
  action: string,
): Promise<{ readonly to: EffectiveLevel | null } | null> {
  const row = await db
    .selectFrom('machine_events')
    .select('details')
    .where('machine_id', '=', machineId)
    .where('action', '=', action)
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (row === undefined) return null;
  const details: unknown = typeof row.details === 'string' ? JSON.parse(row.details) : row.details;
  const to = typeof details === 'object' && details !== null ? (details as { to?: unknown }).to : undefined;
  return { to: asLevel(to) };
}

/**
 * The highest level the hub of the link `linkId` allows this app on its agent `agentId` (its last offer), or null when
 * no offer says. Another hub's offer of an agent with the same id never speaks for it (accounts phase 4b).
 */
export async function hubMaxOf(db: MachinesDb, agentId: string, linkId: string): Promise<EffectiveLevel | null> {
  const row = await db
    .selectFrom('machine_hub_agents')
    .select('max_level')
    .where('link_id', '=', linkId)
    .where('agent_id', '=', agentId)
    .executeTakeFirst();
  return row === undefined ? null : asLevel(row.max_level);
}

/** Records a level the hub chose (a new machine's start above Sandbox, or a move). */
export async function recordHubLevel(
  db: MachinesDb,
  machineId: string,
  from: EffectiveLevel | null,
  to: EffectiveLevel,
): Promise<void> {
  await logEvent(db, machineId, null, HUB_LEVEL_EVENT, { from, to });
}

/**
 * The ceiling to write on an EXISTING agent machine (undefined: keep it): a person's latest choice (restored when a
 * pairing before these rules lowered it; never lowered); else the hub's level, up when the machine places no
 * sandboxes, down only off a level the hub itself chose.
 */
export async function settledCeiling(
  db: MachinesDb,
  machine: Pick<MachineRecord, 'id' | 'ceiling'>,
  sandboxes: boolean,
  hubMax: EffectiveLevel | null,
): Promise<EffectiveLevel | undefined> {
  const person = await latestLevelEvent(db, machine.id, PERSON_LEVEL_EVENT);
  if (person !== null) return person.to !== null && rank(person.to) > rank(machine.ceiling) ? person.to : undefined;
  const start = startingCeiling(sandboxes, hubMax);
  if (rank(start) > rank(machine.ceiling)) return start;
  if (rank(start) === rank(machine.ceiling)) return undefined;
  // Lower only when something says so (it places sandboxes, or an offer allows less), and off the hub's own choice.
  if (!sandboxes && hubMax === null) return undefined;
  const hub = await latestLevelEvent(db, machine.id, HUB_LEVEL_EVENT);
  return hub !== null && hub.to === machine.ceiling ? start : undefined;
}

/** Applies `settledCeiling` and records the move as the hub's (never the person's event). */
export async function settleCeiling(
  db: MachinesDb,
  machine: Pick<MachineRecord, 'id' | 'ceiling'>,
  sandboxes: boolean,
  hubMax: EffectiveLevel | null,
): Promise<EffectiveLevel | undefined> {
  const settled = await settledCeiling(db, machine, sandboxes, hubMax);
  if (settled === undefined) return undefined;
  await db.updateTable('machines').set({ ceiling: settled }).where('id', '=', machine.id).execute();
  await recordHubLevel(db, machine.id, machine.ceiling, settled);
  return settled;
}
