/**
 * Shell commands on an AutoHUB agent share one lease, and a busy agent queues (2026-12-02; ./hub-ssh-pool.ts,
 * ./hub-slots.ts). The real HubAgents on the real local engine, with a stand-in for the hub's side of the link: every
 * frame up is recorded, a `lease.open` granted, a `lease.ssh` answered.
 *
 *  1. On a hub that knows machine slots (its offer carries `relaySlots`), three commands at once take ONE lease, asked
 *     SSH-only (no relay), each a `lease.ssh` on it; it closes after its idle time, and the next command takes another.
 *  2. A lease the hub closes (its kill switch) fails what runs on it with the reason, and is never asked again for it.
 *  3. Stop ends only its own command (`lease.ssh.cancel`), the lease and the other commands stay.
 *  4. On an older hub, past the agent's 16 relay slots a lease WAITS (saying so) instead of being asked and closed
 *     `too-many`; it goes once a slot frees, and past the bounded wait it fails naming the real reason.
 *  5. A lease the agent closed `too-many` says the machine is busy, not "lease-closed".
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkHubMachine } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { hubAgentSeams, hubMachineId, resetHubAgentSeams, type HubAgents } from './hub-agents.ts';
import { hubAgentsOf } from './module.ts';

/** An item up as the stand-in reads it. */
interface Up {
  readonly type: string;
  readonly leaseId?: string;
  readonly requestId?: string;
  readonly command?: string;
  readonly road?: string;
  readonly reason?: string;
}

async function until(what: string, check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

describe('shell commands on an AutoHUB agent share one lease; a busy agent queues', () => {
  let t: TestServer;
  let agents: HubAgents;
  const up: Up[] = [];
  /** How the stand-in answers a `lease.ssh`: at once, or held until released. */
  let holdCommands = false;
  const held: { readonly command: string; readonly release: () => void }[] = [];

  const items = (type: string) => up.filter((item) => item.type === type);
  const answer = (item: Up) => {
    agents.onFrame({
      type: 'lease.sshResult',
      leaseId: item.leaseId ?? '',
      requestId: item.requestId ?? '',
      ok: true,
      exitCode: 0,
      output: `ran ${item.command ?? ''}`,
      truncated: false,
      ms: 1,
      killedBy: null,
    });
  };

  const offer = async (agentId: string, extra: Partial<AppLinkHubMachine>) => {
    agents.onFrame({
      type: 'hubMachines',
      at: new Date().toISOString(),
      machines: [
        {
          agentId,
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
    await until('the offer to land', () => agents.entry(hubMachineId(agentId))?.online === true);
    return hubMachineId(agentId);
  };

  beforeAll(async () => {
    t = await testServer();
    const found = hubAgentsOf(t.built.services);
    if (found === undefined) throw new Error('no hub agents');
    agents = found;
    agents.connect(
      async (batch) => {
        for (const item of batch as readonly Up[]) {
          up.push(item);
          const it = item;
          if (it.type === 'lease.open')
            queueMicrotask(() => {
              agents.onFrame({
                type: 'lease',
                leaseId: it.leaseId ?? '',
                status: 'granted',
                level: 'full',
                route: it.road === 'ssh' ? 'ssh' : 'relay',
              });
            });
          if (it.type === 'lease.ssh') {
            if (holdCommands)
              held.push({
                command: it.command ?? '',
                release: () => {
                  answer(it);
                },
              });
            else
              queueMicrotask(() => {
                answer(it);
              });
          }
        }
        await Promise.resolve();
      },
      ['hubMachines', 'leases'],
    );
  });
  afterEach(() => {
    resetHubAgentSeams();
    holdCommands = false;
    held.length = 0;
  });
  afterAll(async () => {
    await t.close();
  });

  it('1. three commands at once take one SSH-only lease; it closes when idle and the next takes another', async () => {
    hubAgentSeams.sshPoolIdleMs = () => 100;
    up.length = 0;
    const machineId = await offer('agent-pool', { relaySlots: 16 });
    const outcomes = await Promise.all(
      ['a', 'b', 'c'].map((command) => agents.ssh({ leaseId: `cmd-${command}`, machineId, command })),
    );
    expect(outcomes.map((outcome) => outcome.output)).toEqual(['ran a', 'ran b', 'ran c']);
    const opens = items('lease.open');
    expect(opens).toHaveLength(1);
    expect(opens[0]).toMatchObject({ level: 'full', road: 'ssh' });
    expect(new Set(items('lease.ssh').map((item) => item.leaseId))).toEqual(new Set([opens[0]?.leaseId]));
    await until('the idle lease to close', () => items('lease.close').length === 1);
    expect(items('lease.close')[0]).toMatchObject({ leaseId: opens[0]?.leaseId, reason: 'done' });
    await agents.ssh({ leaseId: 'cmd-d', machineId, command: 'd' });
    expect(items('lease.open')).toHaveLength(2);
  });

  it('2. a lease the hub closed fails what runs on it, with the reason, and is not asked again for it', async () => {
    up.length = 0;
    const machineId = await offer('agent-kill', { relaySlots: 16 });
    holdCommands = true;
    const running = agents.ssh({ leaseId: 'cmd-k', machineId, command: 'sleep 100' });
    await until('the command to be sent', () => items('lease.ssh').length === 1);
    const leaseId = items('lease.open')[0]?.leaseId ?? '';
    agents.onFrame({ type: 'lease', leaseId, status: 'closed', reason: 'killed' });
    await expect(running).rejects.toThrow(/kill switch ended the lease on buildbox/);
    expect(items('lease.open')).toHaveLength(1);
    // Only a new command asks the hub again (and the hub decides it like any lease).
    holdCommands = false;
    await agents.ssh({ leaseId: 'cmd-l', machineId, command: 'true' });
    const opens = items('lease.open');
    expect(opens).toHaveLength(2);
    expect(opens[1]?.leaseId).not.toBe(leaseId);
  });

  it('3. Stop ends only its own command: the lease and the other command stay', async () => {
    up.length = 0;
    const machineId = await offer('agent-stop', { relaySlots: 16 });
    holdCommands = true;
    const stop = new AbortController();
    const stopped = agents.ssh({ leaseId: 'cmd-s', machineId, command: 'sleep 100', signal: stop.signal });
    const other = agents.ssh({ leaseId: 'cmd-o', machineId, command: 'echo other' });
    await until('both commands to be sent', () => items('lease.ssh').length === 2);
    stop.abort();
    await expect(stopped).rejects.toThrow(/stopped/);
    const cancel = items('lease.ssh.cancel');
    expect(cancel).toHaveLength(1);
    const sleeping = items('lease.ssh').find((item) => item.command === 'sleep 100');
    expect(cancel[0]?.requestId).toBe(sleeping?.requestId);
    // The lease the commands share stays open (a close of an earlier test's lease may still arrive: not this one).
    expect(items('lease.close').filter((item) => item.leaseId === sleeping?.leaseId)).toHaveLength(0);
    held.find((entry) => entry.command === 'echo other')?.release();
    await expect(other).resolves.toMatchObject({ output: 'ran echo other' });
  });

  it('4. an older hub: past 16 relay slots a lease waits (and says so), goes when one frees, else fails naming why', async () => {
    up.length = 0;
    const machineId = await offer('agent-old', {});
    const leases = await Promise.all(
      Array.from({ length: 16 }, (_, i) => agents.sshLease({ leaseId: `old-${String(i)}`, machineId })),
    );
    expect(items('lease.open')).toHaveLength(16);
    expect(items('lease.open')[0]?.road).toBeUndefined();
    const notes: string[] = [];
    const seventeenth = agents.sshLease({ leaseId: 'old-16', machineId, onWaiting: (note) => notes.push(note) });
    await until('the waiting note', () => notes.length === 1);
    expect(notes).toEqual(['waiting for a free slot on buildbox (16 of 16 in use)…']);
    expect(items('lease.open')).toHaveLength(16);
    leases[0]?.close();
    const taken = await seventeenth;
    expect(items('lease.open')).toHaveLength(17);
    // Bounded: with none freeing, it fails naming the real reason.
    hubAgentSeams.slotWaitMs = () => 150;
    await expect(agents.sshLease({ leaseId: 'old-17', machineId })).rejects.toThrow(/^buildbox is busy: 16 commands open/);
    for (const lease of [...leases.slice(1), taken]) lease.close();
  });

  it('5. a lease the agent closed `too-many` says the machine is busy, not "lease-closed"', async () => {
    up.length = 0;
    const machineId = await offer('agent-full', {});
    holdCommands = true;
    const running = agents.ssh({ leaseId: 'cmd-f', machineId, command: 'true' });
    await until('the command to be sent', () => items('lease.ssh').length === 1);
    const leaseId = items('lease.open')[0]?.leaseId ?? '';
    agents.onFrame({ type: 'lease', leaseId, status: 'closed', reason: 'too-many' });
    await expect(running).rejects.toThrow(/^buildbox is busy: 16 commands open/);
  });
});
