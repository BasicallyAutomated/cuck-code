/**
 * The runner link end to end (ledger A1.8's dial-back, A1.10's admission): a real runner process's code (the Runner
 * over an in-memory engine, its Dialback over Node's WebSocket) dials the real server, the HMAC handshake passes,
 * a sandbox is admitted through the hub host's reservation, and its end reaches the board with its reason. A runner
 * with the wrong secret never registers. Both dialects (L.8): the old hosted build on the old hosted database, local mode on SQLite (the Docker
 * runner is optional there, and the same link takes it when one is configured).
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectCapabilities } from '../../../runner/src/capabilities.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { Dialback } from '../../../runner/src/dialback.ts';
import { answerChallenge, parseChallenge } from '../../../runner/src/protocol.ts';
import { FakeEngine } from '../../../runner/src/fake-engine.ts';
import { resolveRoot } from '../../../runner/src/paths.ts';
import { Runner } from '../../../runner/src/runner.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { fleetOf } from '../fleet/module.ts';
import { sandboxesOf } from './module.ts';

const SECRET = 's'.repeat(40);
const OWNER = '6f1d3a52-6a0c-4f2e-9a43-0c8b3f5e2a11';
const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const UID = process.getuid?.() ?? 1000;

async function until(condition: () => boolean | Promise<boolean>, what: string, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe(`the runner link`, () => {
  let t: TestServer;
  let url: string;
  let base: string;
  const dialbacks: Dialback[] = [];

  beforeAll(async () => {
    t = await testServer(
      { RUNNER_SECRETS: JSON.stringify({ 'test-1': SECRET }), FLEET_HUB_RUNNER_ID: 'test-1' },
      undefined,
    );
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    url = `ws://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}/v1/runner/link`;
    base = await mkdtemp(path.join(tmpdir(), 'cc-link-'));
    await mkdir(path.join(base, 'org', OWNER, PROJECT), { recursive: true });
  });
  afterAll(async () => {
    for (const dialback of dialbacks) dialback.close();
    await t.close();
    await rm(base, { recursive: true, force: true });
  });

  async function runner(runnerId: string, secret: string) {
    let clock = 1_000_000;
    const engine = new FakeEngine();
    let dialback: Dialback | null = null;
    const instance = new Runner(
      parseConfig({
        runnerId,
        hubUrl: url,
        socketPath: '/nonexistent.sock',
        projectRoot: base,
        sandboxUid: UID,
        sandboxGid: UID,
        images: { base: `alpine@sha256:${'3'.repeat(64)}` },
        profiles: { small: { image: 'base', memoryMiB: 1024, cpus: 1, pids: 64, tmpMiB: 16 } },
        idleStopSeconds: 60,
      }),
      {
        engine,
        capabilities: detectCapabilities({ CPUCfsQuota: true, MemTotal: 8 * 1024 ** 3, NCPU: 4 }, {}),
        realRoot: await resolveRoot(base),
        emit: (event) => dialback?.push(event),
        now: () => clock,
      },
    );
    dialback = new Dialback({ url, runnerId, secret, runner: instance, log: () => undefined });
    dialbacks.push(dialback);
    dialback.connect();
    return {
      instance,
      engine,
      advance: (ms: number) => {
        clock += ms;
      },
    };
  }

  it('authenticates a runner, admits its sandbox on the hub host, and carries its end back to the board', async () => {
    const one = await runner('test-1', SECRET);
    const sandboxes = sandboxesOf(t.built.services);
    const fleet = fleetOf(t.built.services);
    if (sandboxes === undefined || fleet === undefined) throw new Error('modules not ready');
    let view: Awaited<ReturnType<typeof sandboxes.ensure>> | null = null;
    await until(async () => {
      try {
        view = await sandboxes.ensure({
          runnerId: 'test-1',
          project: { scope: 'org', ownerId: OWNER, projectId: PROJECT },
          profile: 'small',
          label: 'Sandbox · demo',
          priority: 'interactive',
        });
        return true;
      } catch {
        return false;
      }
    }, 'the runner to register');
    expect(view).not.toBeNull();
    const board = await fleet.board();
    const hub = board.machines.find((machine) => machine.isHub);
    expect(hub?.online).toBe(true);
    expect(hub?.engine?.engine).toBe('docker');
    expect(hub?.jobs.map((job) => job.label)).toEqual(['Sandbox · demo']);
    expect(hub?.reserved.memoryBytes).toBe(1024 * 1024 * 1024);

    one.advance(61_000);
    await one.instance.tick();
    await until(
      async () => ((await fleet.board()).machines.find((m) => m.isHub)?.recent.length ?? 0) > 0,
      'the end to reach the board',
    );
    const after = (await fleet.board()).machines.find((machine) => machine.isHub);
    expect(after?.recent[0]).toMatchObject({
      label: 'Sandbox · demo',
      end: { kind: 'idle-stopped', idleSeconds: 60 },
    });
    expect(after?.jobs).toEqual([]);
    expect(after?.reserved.memoryBytes).toBe(0);
  });

  it('closes the link on a runner with the wrong secret, and on an unknown runner', async () => {
    for (const [runnerId, secret] of [
      ['test-1', 'w'.repeat(40)],
      ['test-9', SECRET],
    ] as const) {
      const socket = new WebSocket(url);
      const closed = new Promise<{ code: number; welcomed: boolean }>((resolve) => {
        let welcomed = false;
        socket.addEventListener('message', (message) => {
          const text = String(message.data);
          if (text.includes('"challenge"'))
            socket.send(JSON.stringify(answerChallenge(secret, runnerId, parseChallenge(text))));
          else welcomed = true;
        });
        socket.addEventListener('close', (event) => {
          resolve({ code: event.code, welcomed });
        });
      });
      const result = await closed;
      expect(result).toEqual({ code: 1008, welcomed: false });
    }
  });
});
