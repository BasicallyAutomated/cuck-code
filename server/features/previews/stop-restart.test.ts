/**
 * Stopping and restarting a live preview's dev server on purpose (./service.ts › stopLive, restartLive), on SQLite in
 * local mode, where the dev server is a real process on this machine: a woken preview is stopped (its port answers
 * nothing, the view reads 'stopped'); a stop while a wake is in flight waits for the wake, then stops what it started
 * (a slow starter: the wake has not listened when the stop begins); restart stops and wakes again (the port answers
 * once more); stopping a stopped preview is a no-op success.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { previewsOf } from './module.ts';
import { loopbackListening } from './local-live.ts';

/** A dev server that answers every request on PORT, on loopback. */
const DEV_SERVER = [
  process.execPath,
  '-e',
  "require('node:http').createServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), '127.0.0.1')",
];

/** A dev server that listens only after a delay: a wake through it stays in flight long enough to race a stop. */
const SLOW_DEV_SERVER = [
  process.execPath,
  '-e',
  "setTimeout(() => require('node:http').createServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), '127.0.0.1'), 2500)",
];

/** A port nothing listens on now (the OS picks it, then it is closed). */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

describe('stopLive and restartLive', () => {
  let t: TestServer;
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'stoprestart-root-'));
    t = await testServer({ PROJECTS_ROOT: root });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: t.local.accessToken, ...(body === undefined ? {} : { body }) });

  function previews() {
    const previews = previewsOf(t.built.services);
    if (previews === undefined) throw new Error('the previews module did not start');
    return previews;
  }

  async function principal() {
    return localPrincipal(t.handle.db, new Date());
  }

  /** A project with a live preview on a free port with `command`; answers its id and port. */
  async function project(command: readonly string[]): Promise<{ id: string; port: number }> {
    const created = await call('POST', '/v1/code/projects', {
      name: `Prev ${randomUUID().slice(0, 6)}`,
      source: { kind: 'empty' },
    });
    expect(created.statusCode, created.body).toBe(200);
    const id = created.json<CodeProject>().id;
    const port = await freePort();
    const set = await call('PUT', `/v1/projects/${id}/previews/live`, { port, command });
    expect(set.statusCode, set.body).toBe(200);
    return { id, port };
  }

  it('stops a running preview: the port answers nothing and the view reads stopped', async () => {
    const { id, port } = await project(DEV_SERVER);
    await previews().wakeLive(id);
    expect(await loopbackListening(port)).toBe(true);
    const stopped = await previews().stopLive(t.handle.db, await principal(), id);
    expect(stopped.state).toBe('stopped');
    expect(await loopbackListening(port)).toBe(false);
  }, 60_000);

  it('a stop while a wake is in flight waits for it, then stops what it started', async () => {
    const { id, port } = await project(SLOW_DEV_SERVER);
    const wake = previews().wakeLive(id);
    // The wake has begun and has not listened yet (the starter sleeps 2.5 s); the stop joins it, then stops the process.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(wake).resolves.toBeUndefined();
    const stopped = await previews().stopLive(t.handle.db, await principal(), id);
    expect(stopped.state).toBe('stopped');
    // Give a late listener (if any) no chance: the port stays free once the stop has run.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(await loopbackListening(port)).toBe(false);
  }, 60_000);

  it('restart stops and wakes again: the port answers once more', async () => {
    const { id, port } = await project(DEV_SERVER);
    await previews().wakeLive(id);
    expect(await loopbackListening(port)).toBe(true);
    const restarted = await previews().restartLive(t.handle.db, await principal(), id);
    expect(restarted.state).toBe('running');
    expect(await loopbackListening(port)).toBe(true);
    const stopped = await previews().stopLive(t.handle.db, await principal(), id);
    expect(stopped.state).toBe('stopped');
  }, 120_000);

  it('stopping a stopped preview is a no-op success', async () => {
    const { id } = await project(DEV_SERVER);
    const stopped = await previews().stopLive(t.handle.db, await principal(), id);
    expect(stopped.state).toBe('stopped');
    const again = await previews().stopLive(t.handle.db, await principal(), id);
    expect(again.state).toBe('stopped');
  }, 60_000);

  it('a project with no live preview is not found', async () => {
    const created = await call('POST', '/v1/code/projects', {
      name: `NoPrev ${randomUUID().slice(0, 6)}`,
      source: { kind: 'empty' },
    });
    const id = created.json<CodeProject>().id;
    let thrown: unknown;
    try {
      await previews().stopLive(t.handle.db, await principal(), id);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toMatch(/preview/i);
  }, 60_000);
});