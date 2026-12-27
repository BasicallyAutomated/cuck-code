/**
 * Stockyard auto-assign (accounts phase 5b, 2026-12-01)
 *
 *  - The switch is the hub's: every `hubMachines` frame says it (`stockyardAutoAssign`, only `true` is on), and this app
 *    keeps what the link's hub last said (`app_link_settings.stockyard_auto_assign`, ./migrations/0011). A 2.11 hub
 *    says nothing: off.
 *  - On: each offered agent of THAT link is assigned to the person its Stockyard item's assignee is here: the hub person
 *    `inventory.assignee.personId` through that link's hub people (./hub-people.ts; a disabled person is nobody). One
 *    Stockyard assignment per machine (../machines/assignments.ts › keepStockyardHolder): a new assignee takes it over;
 *    no assignee, no item, a malformed one, or a person not linked here removes it.
 *  - Off, an agent no longer offered, or the link unpaired (`forgetStockyard`): every Stockyard assignment of that
 *    link goes. A manual assignment is never added, changed or removed here; another link's machines never move.
 *
 * Run after the frame's agents are in (`HubAgents.settled`), in frame order per link (`syncStockyard` chains them).
 */
import {
  checkHubMachinesFrame,
  hubMachineInventory,
  stockyardAutoAssignOf,
  type AppLinkHubMachinesFrame,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { hubAgentsOf, machinesOf } from '../machines/module.ts';
import { findHubPerson } from './hub-people.ts';
import { appLinkDb, loadHostedUiSetting } from './repo.ts';

/** Whether the link's hub last said Stockyard auto-assign is on (off when it never said). */
export async function stockyardAutoAssignOn(db: Kysely<CoreTables>, linkId: string): Promise<boolean> {
  const row = await appLinkDb(db)
    .selectFrom('app_link_settings')
    .select('stockyard_auto_assign')
    .where('link_id', '=', linkId)
    .executeTakeFirst();
  return row?.stockyard_auto_assign === 1;
}

/** Keeps what the link's hub said (a new row keeps "Open this app inside AutoHUB" as it reads now). */
async function storeStockyardAutoAssign(db: Kysely<CoreTables>, linkId: string, on: boolean): Promise<void> {
  if ((await stockyardAutoAssignOn(db, linkId)) === on) return;
  const value = on ? 1 : 0;
  const hostedUi = (await loadHostedUiSetting(db, linkId)) ? 1 : 0;
  await appLinkDb(db)
    .insertInto('app_link_settings')
    .values({ link_id: linkId, hosted_ui: hostedUi, stockyard_auto_assign: value })
    .onConflict((oc) => oc.column('link_id').doUpdateSet({ stockyard_auto_assign: value }))
    .execute();
}

/** The person the agent's Stockyard assignee is here (null: none, not linked on this link, or disabled). */
async function holderOf(
  db: Kysely<CoreTables>,
  linkId: string,
  agent: AppLinkHubMachinesFrame['machines'][number],
): Promise<string | null> {
  const personId = hubMachineInventory(agent)?.assignee?.personId;
  if (personId === undefined) return null;
  const person = await findHubPerson(db, linkId, personId);
  return person === undefined || person.disabled ? null : person.userId;
}

/** Applies one `hubMachines` frame of the link `linkId` to its agents' Stockyard assignments (its agents are in). */
export async function applyStockyard(
  services: AppServices,
  linkId: string,
  frame: AppLinkHubMachinesFrame,
): Promise<void> {
  const machines = machinesOf(services);
  const agents = hubAgentsOf(services);
  // A malformed frame changed nothing (the agents kept the last offer), and changes nothing here.
  if (machines === undefined || agents === undefined || !checkHubMachinesFrame(frame).ok) return;
  const on = stockyardAutoAssignOf(frame);
  await storeStockyardAutoAssign(services.db, linkId, on);
  const kept: string[] = [];
  if (on) {
    for (const agent of frame.machines) {
      const machineId = agents.machineIdOf(agent.agentId, linkId);
      if (machineId === undefined) continue;
      kept.push(machineId);
      await machines.keepStockyardHolder(machineId, await holderOf(services.db, linkId, agent), linkId);
    }
  }
  // Off, or an agent no longer offered: that link's Stockyard assignments on them go.
  await machines.forgetStockyard(linkId, kept);
}

const chains = new WeakMap<AppServices, Map<string, Promise<void>>>();

/**
 * Applies the frame once the machines module has taken it in (`HubAgents.settled`), after the link's earlier frames:
 * the last frame's word is the one that stands. A failure is logged; the next frame tries again.
 */
export function syncStockyard(services: AppServices, linkId: string, frame: AppLinkHubMachinesFrame): Promise<void> {
  let perLink = chains.get(services);
  if (perLink === undefined) {
    perLink = new Map();
    chains.set(services, perLink);
  }
  const next = (perLink.get(linkId) ?? Promise.resolve())
    .then(() => hubAgentsOf(services)?.settled(linkId))
    .then(() => applyStockyard(services, linkId, frame))
    .catch((error: unknown) => {
      services.log.warn({ err: error, linkId }, 'app link: the Stockyard assignments could not be kept in step');
    });
  perLink.set(linkId, next);
  return next;
}

/** The link was unpaired: its Stockyard assignments go, and its switch reads off until its hub says again. */
export async function forgetStockyard(services: AppServices, linkId: string): Promise<void> {
  await chains.get(services)?.get(linkId);
  await machinesOf(services)?.forgetStockyard(linkId, []);
  await storeStockyardAutoAssign(services.db, linkId, false);
}

/** Resolves once the link's frames handed to `syncStockyard` so far are applied (a proof waits on it). */
export const stockyardSettled = (services: AppServices, linkId: string): Promise<void> =>
  chains.get(services)?.get(linkId) ?? Promise.resolve();
