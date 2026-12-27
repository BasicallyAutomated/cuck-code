/**
 * The worker gateway (L.18) follows the LAN page's interface AT ONCE: on a machine with two private cards (wired and
 * Wi-Fi, so no card is taken by itself), the gateway serves nowhere until the person picks one, and the answer to
 * that pick (`PUT /v1/lan { interface }`, what `cuck serve --interface <card>` sends) comes only after the gateway is
 * listening there. It used to take the pick at its next network check, up to five seconds later, so a worker pairing
 * straight after `cuck serve` found it not running (seen on a Hyper-V card, which is never taken by itself).
 *
 * Negative control: the first check reads the gateway BEFORE the pick, where it must not be running; without the
 * follower (lan/module.ts `onLanPageChange`) the read right after the pick is the same, and the second check fails.
 */
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorkerGateway } from '../../../src/api/contract/index.ts';
import { listInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { createLanModule } from '../lan/module.ts';

const TOKEN = 'f'.repeat(64);

/** This machine's real private IPv4 (the gateway must bind an address that exists). */
const real = listInterfaces().find((i) => i.private && !i.virtual) ?? listInterfaces().find((i) => i.private) ?? null;
const realInfo = (): NetworkInterfaceInfo | null => {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && a.address === real?.address) return a;
  }
  return null;
};

describe.skipIf(real === null)('the worker gateway follows the LAN page interface at once', () => {
  let t: TestServer;
  let engine = '';

  const desktop = async (method: string, route: string, body?: unknown) => {
    const response = await fetch(`${engine}${route}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  };
  const gateway = async (): Promise<WorkerGateway> => {
    const answer = await desktop('GET', '/v1/worker-gateway');
    expect(answer.status).toBe(200);
    return answer.body as WorkerGateway;
  };

  beforeAll(async () => {
    const info = realInfo();
    if (info === null) throw new Error('no private IPv4 on this machine');
    // Two physical private cards: the page takes neither by itself (core/lan/network.ts autoInterface).
    const fake: Record<string, NetworkInterfaceInfo[]> = {
      'eth-lab': [{ ...info, mac: 'a4:bb:6d:00:00:03' }],
      'wifi-lab': [
        {
          address: '10.251.7.7',
          netmask: '255.255.255.0',
          mac: 'a4:bb:6d:00:00:04',
          family: 'IPv4',
          internal: false,
          cidr: null,
        },
      ],
    };
    const modules = [
      ...LOCAL_MODULES.filter((m) => m.id !== 'lan'),
      createLanModule({ interfaces: () => fake, checkEveryMs: 50 }),
    ];
    t = await testServer(
      { LOCAL_TOKEN: TOKEN, LAN_PORT: '0', LAN_PREVIEW_PORT: '0', WORKER_GATEWAY_PORT: '0' },
      modules,
    );
    await t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const address = t.built.app.server.address();
    if (typeof address !== 'object' || address === null) throw new Error('the engine did not listen');
    engine = `http://127.0.0.1:${String(address.port)}`;
  });
  afterAll(async () => {
    await t.close();
  });

  it('serves nowhere before the pick (negative control)', async () => {
    expect(await gateway()).toMatchObject({ running: false, url: null, problem: 'no-network' });
  });

  it('is listening on the picked card when the pick is answered', async () => {
    const picked = await desktop('PUT', '/v1/lan', { enabled: true, skipPassword: true, interface: 'eth-lab' });
    expect(picked.status).toBe(200);
    const g = await gateway();
    expect(g).toMatchObject({ running: true, problem: null });
    expect(new URL(g.url ?? 'https://x:1').hostname).toBe(real?.address);
  });
});
