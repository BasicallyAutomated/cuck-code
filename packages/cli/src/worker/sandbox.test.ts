/**
 * Sandbox placement on a worker (A3.6), through the real wire: the hub's `WorkerLink` opens a session with
 * `placement: 'sandbox'`, the worker's host factory builds it over the worker's runner, and every command reaches the
 * engine as a runner exec in the project's sandbox (`HostExecEngine` runs those execs as host processes in the bind
 * source, so no container engine is needed here; the real engine is the disposable target's proof). A direct session
 * never touches the engine; a sandbox the worker cannot place is refused, never run directly instead.
 */
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../../../../runner/src/config.ts';
import { HostExecEngine } from '../../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../../runner/src/worker-mode/index.ts';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair } from '../../../tool-host/src/wire/worker.ts';
import { hostFactory } from './command.ts';

const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const UID = process.getuid?.() ?? 1000;
const posix = process.platform !== 'win32';

let base: string;
let folder: string;
let engine: HostExecEngine;
let runner: WorkerRunner;
let link: WorkerLink;
let side: WorkerSide;

async function connect(withRunner: boolean): Promise<void> {
  side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: hostFactory([base], true, process.env, withRunner ? runner : null),
  });
  link = new WorkerLink();
  const [hub, worker] = workerSocketPair();
  link.attach(hub);
  side.attach(worker);
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-worker-sandbox-')));
  folder = path.join(base, 'server', PROJECT);
  await mkdir(folder, { recursive: true });
  engine = new HostExecEngine();
  runner = new WorkerRunner({
    config: parseConfig({
      runnerId: 'worker-1',
      hubUrl: 'ws://127.0.0.1:1/unused',
      socketPath: '/nonexistent.sock',
      projectRoot: base,
      sandboxUid: UID,
      sandboxGid: UID,
      images: { base: `alpine@sha256:${'2'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    engine,
    realRoot: base,
  });
});
afterEach(async () => {
  link.close();
  await side.close();
  runner.close();
  await rm(base, { recursive: true, force: true });
});

describe.skipIf(!posix)('sandbox placement on a worker (A3.6)', () => {
  it('runs a sandbox session’s commands as runner execs in the project’s sandbox', async () => {
    await connect(true);
    const session = await link.openSession('s1', folder, 'bypass', { placement: 'sandbox' });
    const result = await session.call({ id: 'c1', tool: 'cmd.run', input: { command: 'echo made > made.txt; pwd' } });
    expect(result.ok && (result.output as { stdout: string }).stdout.trim()).toBe(folder);
    expect(await readFile(path.join(folder, 'made.txt'), 'utf8')).toBe('made\n');
    const runs = engine.execs.filter((exec) => exec.argv.includes('cc-run'));
    expect(runs).toHaveLength(1);
    expect(runs[0]?.cwd).toBe('/work');
    expect(runs[0]?.argv.slice(0, 2)).toEqual(['/usr/bin/env', '-i']);
    expect(engine.calls.filter((call) => call.startsWith('create'))).toHaveLength(1);
    // Files stay the worker's: a read never goes through the engine.
    const before = engine.execs.length;
    expect((await session.call({ id: 'c2', tool: 'fs.read', input: { path: 'made.txt' } })).ok).toBe(true);
    expect(engine.execs).toHaveLength(before);
    session.close();
  });

  it('ending the session kills a running command inside the sandbox', async () => {
    await connect(true);
    const session = await link.openSession('s2', folder, 'bypass', { placement: 'sandbox' });
    const running = session.call({ id: 'c', tool: 'cmd.run', input: { command: 'sleep 5; echo late > late.txt' } });
    await expect.poll(() => engine.execs.some((exec) => exec.argv.includes('cc-run'))).toBe(true);
    session.close();
    expect((await running).ok).toBe(false);
    await expect.poll(() => engine.execs.some((exec) => exec.argv.includes('cc-kill'))).toBe(true);
  });

  it('a direct session never touches the engine', async () => {
    await connect(true);
    const session = await link.openSession('d1', folder, 'bypass');
    expect((await session.call({ id: 'c', tool: 'cmd.run', input: { command: 'echo direct' } })).ok).toBe(true);
    expect(engine.execs).toHaveLength(0);
    session.close();
  });

  it('refuses a sandbox it cannot place: no runner, or a folder outside the runner’s layout', async () => {
    await connect(false);
    await expect(link.openSession('n1', folder, 'plan', { placement: 'sandbox' })).rejects.toThrow();
    link.close();
    await side.close();
    await connect(true);
    await expect(link.openSession('n2', base, 'plan', { placement: 'sandbox' })).rejects.toThrow();
    expect(engine.execs).toHaveLength(0);
  });
});
