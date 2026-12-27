/**
 * Stockyard on the offer (accounts phase 5b, ./leases.ts): an agent's `inventory` is read through
 * `hubMachineInventory` (a malformed one reads as none, and never costs the frame its agent), and the frame's
 * `stockyardAutoAssign` through `stockyardAutoAssignOf` (only `true` is on).
 */
import { describe, expect, it } from 'vitest';
import {
  APP_LINK_MAX_INVENTORY_TEXT,
  checkHubMachinesFrame,
  hubMachineInventory,
  stockyardAutoAssignOf,
  type AppLinkHubMachine,
  type AppLinkHubMachinesFrame,
} from './leases.ts';

const agent = (extra: Record<string, unknown>): AppLinkHubMachine =>
  ({
    agentId: 'agent-1',
    name: 'build-box',
    platform: 'linux',
    online: true,
    maxLevel: 'full',
    routes: ['relay'],
    fingerprint: null,
    ...extra,
  }) as unknown as AppLinkHubMachine;
const frameOf = (machine: AppLinkHubMachine, extra: Record<string, unknown> = {}): AppLinkHubMachinesFrame =>
  ({
    type: 'hubMachines',
    at: '2026-12-06T00:00:00.000Z',
    machines: [machine],
    ...extra,
  }) as unknown as AppLinkHubMachinesFrame;

const ITEM = {
  itemId: 'item-7',
  assetTag: 'AT-0007',
  name: 'Bench PC',
  manufacturer: 'Dell',
  model: 'OptiPlex',
  location: 'Lab',
  status: 'deployed',
  assignee: { personId: 'p-ada', name: 'Ada' },
  custodian: null,
};

describe('an offered agent’s Stockyard item', () => {
  it('is read as the hub sent it, with absent text fields as null', () => {
    expect(hubMachineInventory(agent({ inventory: ITEM }))).toEqual(ITEM);
    expect(hubMachineInventory(agent({ inventory: { itemId: 'i', assignee: null } }))).toEqual({
      itemId: 'i',
      assetTag: null,
      name: null,
      manufacturer: null,
      model: null,
      location: null,
      status: null,
      assignee: null,
      custodian: null,
    });
  });

  it('is none when absent, null (the item was deleted) or malformed; the agent stays in the frame', () => {
    const malformed: unknown[] = [
      undefined,
      null,
      'item-7',
      { ...ITEM, itemId: '' },
      { ...ITEM, itemId: 7 },
      { ...ITEM, model: 42 },
      { ...ITEM, location: 'x'.repeat(APP_LINK_MAX_INVENTORY_TEXT + 1) },
      { ...ITEM, assignee: { personId: '', name: 'Ada' } },
      { ...ITEM, assignee: { personId: 'p-ada' } },
      { ...ITEM, assignee: 'p-ada' },
      { ...ITEM, custodian: { personId: 9, name: 'Bo' } },
    ];
    for (const inventory of malformed) {
      const machine = agent(inventory === undefined ? {} : { inventory });
      expect(hubMachineInventory(machine)).toBeNull();
      expect(checkHubMachinesFrame(frameOf(machine))).toEqual({ ok: true });
    }
  });

  it('keeps only the fields it names', () => {
    const read = hubMachineInventory(
      agent({ inventory: { ...ITEM, secret: 'x', assignee: { ...ITEM.assignee, x: 1 } } }),
    );
    expect(read).toEqual(ITEM);
  });
});

describe('the frame’s stockyardAutoAssign', () => {
  it('is on only for true; absent (a 2.11 hub) and anything else are off, and the frame stays well formed', () => {
    const machine = agent({ inventory: ITEM });
    expect(stockyardAutoAssignOf(frameOf(machine, { stockyardAutoAssign: true }))).toBe(true);
    for (const extra of [
      {},
      { stockyardAutoAssign: false },
      { stockyardAutoAssign: 'true' },
      { stockyardAutoAssign: 1 },
    ]) {
      const frame = frameOf(machine, extra);
      expect(stockyardAutoAssignOf(frame)).toBe(false);
      expect(checkHubMachinesFrame(frame)).toEqual({ ok: true });
    }
  });
});
