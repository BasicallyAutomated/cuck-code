/** Machine slots (./leases.ts): a hub-offered machine's `relaySlots`, checked like every other field of the offer. */
import { describe, expect, it } from 'vitest';
import {
  APP_LINK_DEFAULT_RELAY_SLOTS,
  APP_LINK_MAX_RELAY_SLOTS,
  checkHubMachinesFrame,
  relaySlotsOk,
} from './leases.ts';

const frame = (extra: Record<string, unknown>) => ({
  type: 'hubMachines',
  at: '2026-12-02T00:00:00.000Z',
  machines: [
    {
      agentId: 'agent-1',
      name: 'buildbox',
      platform: 'linux',
      online: true,
      maxLevel: 'full',
      routes: ['relay', 'ssh'],
      fingerprint: null,
      ...extra,
    },
  ],
});

describe('relaySlots on a hubMachines entry', () => {
  it('takes a whole number from 1 to the most, and an entry without it', () => {
    expect(checkHubMachinesFrame(frame({}))).toEqual({ ok: true });
    expect(checkHubMachinesFrame(frame({ relaySlots: 1 }))).toEqual({ ok: true });
    expect(checkHubMachinesFrame(frame({ relaySlots: 48 }))).toEqual({ ok: true });
    expect(checkHubMachinesFrame(frame({ relaySlots: APP_LINK_MAX_RELAY_SLOTS }))).toEqual({ ok: true });
  });
  it('refuses the frame for zero, a fraction, too many or not a number', () => {
    for (const relaySlots of [0, 2.5, APP_LINK_MAX_RELAY_SLOTS + 1, '16', null])
      expect(checkHubMachinesFrame(frame({ relaySlots }))).toMatchObject({ ok: false, code: 'malformed' });
  });
  it('the default is the agent’s built-in 16, within the bounds', () => {
    expect(APP_LINK_DEFAULT_RELAY_SLOTS).toBe(16);
    expect(relaySlotsOk(APP_LINK_DEFAULT_RELAY_SLOTS)).toBe(true);
  });
});
