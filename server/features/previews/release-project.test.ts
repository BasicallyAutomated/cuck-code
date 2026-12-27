/**
 * Deleting a project stops its preview servers (./module.ts › `releaseProject`, ./service.ts › releaseProject), on
 * SQLite in local mode, where a live preview's dev server is a real process on this machine: two projects each get a
 * live preview woken to a running dev server; the first project is deleted; its dev server no longer answers on its
 * port (the port is free again) while the second project's keeps answering. Negative control: under the delete's
 * `skipRelease` mutant (../code/projects-delete.ts › projectDeleteSeams) no module is told, and the deleted project's
 * dev server is still running.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { projectDeleteSeams } from '../code/projects-delete.ts';
import { loopbackListening } from './local-live.ts';

/** A dev server that answers every request on PORT, on loopback. */
const DEV_SERVER = [
  process.execPath,
  '-e',
  "require('node:http').createServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), '127.0.0.1')",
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

describe('deleting a project stops its previews', () => {
  let t: TestServer;
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'delprev-root-'));
    t = await testServer({ PROJECTS_ROOT: root });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });
  afterEach(() => {
    projectDeleteSeams.mutant = undefined;
  });

  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: t.local.accessToken, ...(body === undefined ? {} : { body }) });

  /** A project with a live preview whose dev server is running; answers its id and port. */
  async function previewed(name: string): Promise<{ id: string; port: number }> {
    const created = await call('POST', '/v1/code/projects', { name, source: { kind: 'empty' } });
    expect(created.statusCode, created.body).toBe(200);
    const id = created.json<CodeProject>().id;
    const port = await freePort();
    const set = await call('PUT', `/v1/projects/${id}/previews/live`, { port, command: DEV_SERVER });
    expect(set.statusCode, set.body).toBe(200);
    const opened = await call('POST', `/v1/projects/${id}/previews/live/open`);
    expect(opened.statusCode, opened.body).toBe(200);
    expect(await loopbackListening(port)).toBe(true);
    return { id, port };
  }

  /** Deletes a fresh previewed project beside a kept one; answers whether each dev server still answers. */
  async function deleteOne(): Promise<{ deletedRunning: boolean; keptRunning: boolean }> {
    const gone = await previewed(`Gone ${randomUUID().slice(0, 6)}`);
    const kept = await previewed(`Kept ${randomUUID().slice(0, 6)}`);
    const deleted = await call('DELETE', `/v1/code/projects/${gone.id}`);
    expect(deleted.statusCode, deleted.body).toBe(200);
    const result = {
      deletedRunning: await loopbackListening(gone.port),
      keptRunning: await loopbackListening(kept.port),
    };
    const removed = await call('DELETE', `/v1/code/projects/${kept.id}`);
    expect(removed.statusCode, removed.body).toBe(200);
    return result;
  }

  it('stops the deleted project’s dev server and keeps another project’s running', async () => {
    expect(await deleteOne()).toEqual({ deletedRunning: false, keptRunning: true });
  });

  it('negative control: with the release skipped, the deleted project’s dev server keeps running', async () => {
    projectDeleteSeams.mutant = 'skipRelease';
    const result = await deleteOne();
    expect(result).toEqual({ deletedRunning: true, keptRunning: true });
  });
});
