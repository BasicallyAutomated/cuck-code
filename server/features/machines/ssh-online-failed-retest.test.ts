/**
 * A failed probe is not the machine's state for long (2026-12-07: probes taken during an app update left Linux
 * machines "not connected" in list_machines, though they worked right after). A failed probe older than
 * FAILED_PROBE_FRESH_MS is redone before a list reports the machine.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { machinesOf } from './module.ts';
import type { ProbeResult } from './ssh/scan.ts';
import { PROBE_FRESH_MS, type SshMachines } from './ssh/service.ts';
import { machinesToolPort } from './tool-port.ts';

const answers = vi.hoisted(() => new Map<string, () => Promise<ProbeResult>>());

vi.mock('./ssh/scan.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./ssh/scan.ts')>();
  return {
    ...original,
    probe: (endpoint: { readonly host: string }) => {
      const answer = answers.get(endpoint.host);
      if (answer === undefined) throw new Error(`no probe answer for ${endpoint.host}`);
      return answer();
    },
  };
});

const passed: ProbeResult = {
  ok: true,
  problem: null,
  presented: null,
  whoami: 'root',
  system: 'Linux x86_64',
  git: 'git version 2.43.0',
  folder: '/root/projects',
  platform: 'linux',
  arch: 'x86_64',
};
const timedOut: ProbeResult = { ...passed, ok: false, problem: 'timeout', whoami: null, folder: null };

const hostKeyLine = (): string => {
  const type = Buffer.from('ssh-ed25519');
  const key = randomBytes(32);
  const length = (value: Buffer): Buffer => {
    const out = Buffer.alloc(4);
    out.writeUInt32BE(value.length);
    return out;
  };
  return `ssh-ed25519 ${Buffer.concat([length(type), type, length(key), key]).toString('base64')}`;
};

describe('a failed probe is retested before list_machines reports not connected', () => {
  let t: TestServer;
  let ssh: SshMachines;
  beforeAll(async () => {
    t = await testServer();
    const service = machinesOf(t.built.services);
    if (service?.ssh === null || service?.ssh === undefined) throw new Error('SSH machines are not ready');
    ssh = service.ssh;
  });
  afterAll(async () => {
    await t.close();
  });

  it('retests a failed probe that is a minute old (younger than the pass window)', async () => {
    answers.set('blip.example', () => Promise.resolve(passed));
    await ssh.create({
      name: 'blip.example',
      ownerId: t.local.userId,
      ceiling: 'full',
      host: 'blip.example',
      port: 22,
      username: 'root',
      credential: { kind: 'key', privateKey: 'a key the stand-in probe never reads' },
      hostKey: hostKeyLine(),
      folder: '/root/projects',
    });
    const list = async () => {
      const machines = machinesOf(t.built.services);
      if (machines === undefined) throw new Error('the machines module is not running');
      const { visible } = await machinesToolPort(machines, t.local.userId).list({
        id: 's-1',
        parentId: null,
      } as unknown as AgentSession);
      return visible.find((view) => view.name === 'blip.example');
    };
    t.advance(PROBE_FRESH_MS + 60_000);
    answers.set('blip.example', () => Promise.resolve(timedOut));
    expect(await list()).toMatchObject({ connected: false });
    // The machine is back a minute later: the old failure is not its state.
    t.advance(60_000);
    answers.set('blip.example', () => Promise.resolve(passed));
    expect(await list()).toMatchObject({ connected: true });
  });
});
