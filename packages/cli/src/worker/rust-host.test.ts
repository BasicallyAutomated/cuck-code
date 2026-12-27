/**
 * `worker run --rust-host` (A3.9): the Rust host's worker side behind this process's socket. Through the real wire
 * (the hub's `WorkerLink` over a socket pair) into the real binary: its `hello` gives the tools and the enforcement
 * report the self-report carries, a session's commands run there, a lease's limits reach it, and a dropped socket
 * holds a result across the reconnect. Needs `TOOL_HOST_RUST_BIN` (the built `tool-host`), like the conformance suite.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkerLink, workerSocketPair } from '../../../tool-host/src/wire/worker.ts';
import { rustHello, RustHostRelay } from './rust-host.ts';

const binary = process.env['TOOL_HOST_RUST_BIN'];
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

async function folder(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-rust-host-')));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

describe.skipIf(binary === undefined || binary === '')('worker run --rust-host (A3.9)', () => {
  const options = (root: string) => ({
    binary: binary ?? '',
    roots: [root],
    allowBypass: true,
    env: process.env,
  });

  it('answers hello with its tools and its enforcement report (hard on Windows, none elsewhere)', async () => {
    const root = await folder();
    const hello = await rustHello(options(root), root);
    expect(hello.tools).toContain('cmd.run');
    const level = process.platform === 'win32' ? 'hard' : 'none';
    expect(hello.enforcement).toMatchObject({ memory: level, cpu: level, pids: level });
  });

  it('serves a session over the relayed socket, and holds a result across a dropped connection', async () => {
    const root = await folder();
    const relay = new RustHostRelay(options(root));
    cleanup.push(() => relay.close());
    const link = new WorkerLink();
    cleanup.push(() => {
      link.close();
      return Promise.resolve();
    });
    const first = workerSocketPair();
    link.attach(first[0]);
    relay.attach(first[1]);
    const session = await link.openSession('s1', root, 'bypass', {
      limits: { memoryBytes: 256 * 1024 * 1024, cores: 1 },
    });
    const ran = await session.call({ id: 'c1', tool: 'cmd.run', input: { command: 'echo relayed' } });
    expect(ran.ok && (ran.output as { stdout: string }).stdout.trim()).toBe('relayed');
    // A call in flight when the socket drops: the Rust side holds its result and sends it after the next `A`.
    const late = session.call({ id: 'c2', tool: 'cmd.run', input: { command: 'sleep 0.4; echo late' } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    first.sever();
    await new Promise((resolve) => setTimeout(resolve, 600));
    const second = workerSocketPair();
    link.attach(second[0]);
    relay.attach(second[1]);
    const result = await late;
    expect(result.ok && (result.output as { stdout: string }).stdout.trim()).toBe('late');
  });

  it('a malformed limit refuses the session there, never runs it uncapped', async () => {
    const root = await folder();
    const relay = new RustHostRelay(options(root));
    cleanup.push(() => relay.close());
    const link = new WorkerLink();
    cleanup.push(() => {
      link.close();
      return Promise.resolve();
    });
    const pair = workerSocketPair();
    link.attach(pair[0]);
    relay.attach(pair[1]);
    await expect(link.openSession('bad', root, 'bypass', { limits: { memoryBytes: 0, cores: 1 } })).rejects.toThrow();
  });
});
