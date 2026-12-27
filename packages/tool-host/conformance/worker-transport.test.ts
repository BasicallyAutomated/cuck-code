/**
 * The worker connection's own guarantees (A3.1; A0.4 § Recommendation), each a case:
 *  - a 1 MiB write crosses as frames of at most 64 KiB, and another session's call waits about one frame behind
 *    it — the negative control sends the same write as ONE frame and measures the head-of-line delay it causes;
 *  - a killed socket: the worker reattaches, the running call finishes and its result arrives, nothing re-runs;
 *  - a dropped link: a result finished while offline is held and delivered on reattach; calls made offline queue;
 *  - a worker RESTART: what was running is reported `internal: host restarted`, its session ends, nothing re-runs.
 *
 * Every command is `node -e …`, which reads the same under /bin/sh and cmd.exe, so the suite also runs on Windows
 * (the rq windows shard): the worker's channel there is the same code with cmd.exe and `taskkill /T` underneath.
 */
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../src/policy/commands.ts';
import { createNodeToolHost } from '../src/node/index.ts';
import type { WorkerJournal } from '../src/wire/worker-journal.ts';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair, type WorkerSession } from '../src/wire/worker.ts';
import { WORKER_LIMITS } from '../src/protocol/limits.ts';
import { materialize } from './factories.ts';
import { standardFixture } from './fixture.ts';

const MIB = 1024 * 1024;

/** A command that waits `ms`, then appends `line` to `file` (or prints it): the same on /bin/sh and cmd.exe. */
const later = (ms: number, line: string, file?: string): string =>
  `node -e "setTimeout(() => ${
    file === undefined ? `console.log('${line}')` : `require('fs').appendFileSync('${file}', '${line}\\n')`
  }, ${String(ms)})"`;
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
}, 30_000);

async function worker(journal: WorkerJournal = memoryJournal(), maxFrameBytes?: number): Promise<WorkerSide> {
  const side = await WorkerSide.start({
    journal,
    ...(maxFrameBytes === undefined ? {} : { maxFrameBytes }),
    createHost: (open) =>
      createNodeToolHost({
        root: open.root,
        env: process.env,
        permissions: {
          mode: open.permissionMode,
          allowBypass: true,
          commands: new CommandPolicy({ allow: [], deny: DEFAULT_DENY_PATTERNS }),
        },
      }),
  });
  cleanups.push(() => side.close());
  return side;
}

async function project(): Promise<string> {
  const { root, base } = await materialize(standardFixture());
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  return root;
}

function connect(link: WorkerLink, side: WorkerSide, bytesPerMs?: number): ReturnType<typeof workerSocketPair> {
  const pair = workerSocketPair(bytesPerMs === undefined ? {} : { bytesPerMs });
  link.attach(pair[0]);
  side.attach(pair[1]);
  return pair;
}

/** A journal whose writes stop at `crash()`: what a killed process leaves on disk. */
function crashable(inner: ReturnType<typeof memoryJournal>): { journal: WorkerJournal; crash: () => void } {
  let dead = false;
  const guard =
    <A extends unknown[]>(write: (...args: A) => Promise<void>) =>
    (...args: A): Promise<void> =>
      dead ? Promise.resolve() : write(...args);
  return {
    journal: {
      load: () => inner.load(),
      take: guard((s: string, id: string) => inner.take(s, id)),
      done: guard((s: string, id: string) => inner.done(s, id)),
      ack: guard((s: string, id: string) => inner.ack(s, id)),
      markLost: guard(() => inner.markLost()),
      openSession: guard((open: Parameters<WorkerJournal['openSession']>[0]) => inner.openSession(open)),
      closeSession: guard((s: string) => inner.closeSession(s)),
    },
    crash: () => {
      dead = true;
    },
  };
}

const ok = async (session: WorkerSession, id: string, tool: string, input: unknown): Promise<unknown> => {
  const result = await session.call({ id, tool, input });
  if (!result.ok) throw new Error(`${tool}: ${result.error.code} ${result.error.message}`);
  return result.output;
};

/** How long session B's small call waits while session A writes 1 MiB, at 10 MB/s. */
async function headOfLine(maxFrameBytes: number): Promise<{ readonly waitMs: number; readonly sizes: number[] }> {
  const root = await project();
  const link = new WorkerLink({ maxFrameBytes });
  const side = await worker(memoryJournal(), maxFrameBytes);
  const pair = connect(link, side, 10_000);
  cleanups.push(() => {
    link.close();
    return Promise.resolve();
  });
  const a = await link.openSession('a', root, 'bypass');
  const b = await link.openSession('b', root, 'bypass');
  const big = 'x'.repeat(MIB);
  const write = a.call({ id: 'w', tool: 'fs.write', input: { path: 'big.txt', content: big } });
  await new Promise((resolve) => setTimeout(resolve, 2));
  const started = performance.now();
  await ok(b, 's', 'fs.stat', { path: 'README.md' });
  const waitMs = performance.now() - started;
  expect((await write).ok).toBe(true);
  return { waitMs, sizes: pair.frameSizes[0] ?? [] };
}

describe('the worker connection', () => {
  it('chunks a 1 MiB write into frames of at most 64 KiB, and a neighbour waits about one frame', async () => {
    const chunked = await headOfLine(WORKER_LIMITS.maxSharedFrameBytes);
    expect(Math.max(...chunked.sizes)).toBeLessThanOrEqual(WORKER_LIMITS.maxSharedFrameBytes);
    expect(chunked.sizes.filter((size) => size > 60 * 1024).length).toBeGreaterThanOrEqual(16);
    // Negative control: the same write as one frame occupies the link for ~105 ms and the neighbour waits for it.
    const whole = await headOfLine(32 * MIB);
    expect(Math.max(...whole.sizes)).toBeGreaterThan(MIB);
    expect(whole.waitMs).toBeGreaterThan(60);
    expect(chunked.waitMs).toBeLessThan(whole.waitMs / 3);
  });

  it('a killed socket reattaches; the running call finishes on the new socket and nothing re-runs', async () => {
    const root = await project();
    const journal = memoryJournal();
    const link = new WorkerLink();
    const side = await worker(journal);
    const first = connect(link, side);
    const session = await link.openSession('k', root, 'bypass');
    const call = session.call({ id: 'c', tool: 'cmd.run', input: { command: later(400, 'ran', 'runs.txt') } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    first.sever();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(link.connected).toBe(false);
    connect(link, side);
    const result = await call;
    expect(result.ok).toBe(true);
    expect(await readFile(path.join(root, 'runs.txt'), 'utf8')).toBe('ran\n');
    expect(journal.takes).toBe(1 + 0);
    expect((await journal.load()).entries).toEqual([]);
    link.close();
  });

  it('a dropped link: a result finished offline is held and delivered; calls made offline queue', async () => {
    const root = await project();
    const journal = memoryJournal();
    const link = new WorkerLink();
    const side = await worker(journal);
    const first = connect(link, side);
    const session = await link.openSession('d', root, 'bypass');
    const call = session.call({ id: 'c1', tool: 'cmd.run', input: { command: later(200, 'once') } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    first.sever();
    const offline = session.call({ id: 'c2', tool: 'fs.stat', input: { path: 'README.md' } });
    await expect
      .poll(async () => (await journal.load()).entries, { timeout: 5000 })
      .toEqual([{ s: 'd', id: 'c1', state: 'done' }]);
    connect(link, side);
    const [held, queued] = await Promise.all([call, offline]);
    expect(held.ok && (held.output as { stdout: string }).stdout).toBe('once\n');
    expect(queued.ok).toBe(true);
    await expect.poll(async () => (await journal.load()).entries).toEqual([]);
    expect(journal.takes).toBe(2);
    link.close();
  });

  it('a worker restart: the running call is internal: host restarted, the session ends, nothing re-runs', async () => {
    const root = await project();
    const journal = memoryJournal();
    const dying = crashable(journal);
    const link = new WorkerLink();
    const before = await worker(dying.journal);
    const first = connect(link, before);
    const session = await link.openSession('r', root, 'bypass');
    const call = session.call({ id: 'c', tool: 'cmd.run', input: { command: later(300, 'ran', 'runs.txt') } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    first.sever();
    // The process dies: its journal stops where it was and its children go with it.
    dying.crash();
    await before.close();
    const after = await worker(journal);
    connect(link, after);
    const result = await call;
    expect(result.ok ? null : result.error).toEqual({ code: 'internal', message: 'host restarted' });
    expect(await session.ended).toBe('worker_shutdown');
    // Long enough for the killed command to have written, had it lived (its runtime starts in well under a second).
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(await readFile(path.join(root, 'runs.txt'), 'utf8').catch(() => null)).toBeNull();
    expect(journal.takes).toBe(1);
    await expect.poll(async () => (await journal.load()).entries).toEqual([]);
    link.close();
  });

  it('ending a session from the hub disposes the host on the worker: a running command is stopped', async () => {
    const root = await project();
    const link = new WorkerLink();
    const side = await worker();
    connect(link, side);
    const session = await link.openSession('x', root, 'bypass');
    const call = session.call({ id: 'c', tool: 'cmd.run', input: { command: later(1500, 'late', 'runs.txt') } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    session.end('revoked');
    expect((await call).ok).toBe(false);
    await expect.poll(() => side.sessionCount).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(await readFile(path.join(root, 'runs.txt'), 'utf8').catch(() => null)).toBeNull();
    link.close();
  }, 15_000);
});
