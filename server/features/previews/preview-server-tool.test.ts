/**
 * The `preview_server` tool through the REAL tool path: one lap from the tool's `execute` over the real
 * `previewAccessFor` port into the REAL PreviewService, on SQLite in local mode, where the live preview's dev server
 * is a real process on this machine. A running preview → tool 'stop' → the port stops answering and the answer reads
 * 'stopped'; tool 'restart' → the port answers again and reads 'running'. A test that mocks the service away would
 * miss this seam (the tool's input, the port's refusal mapping, the service's stop-then-wake ordering).
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPreviewToolSet, type AgentToolContext } from '@cuckcode/agent-runtime/tools';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { previewAccessFor } from './access-port.ts';
import { choicesOf, previewsOf } from './module.ts';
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

describe('preview_server through the real tool path into the real service', () => {
  let t: TestServer;
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'preview-server-tool-root-'));
    t = await testServer({ PROJECTS_ROOT: root });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: t.local.accessToken, ...(body === undefined ? {} : { body }) });

  it('stops a running preview through the tool, then restarts it', async () => {
    // A project with a live preview, woken: a real dev server listening on a real port.
    const created = await call('POST', '/v1/code/projects', {
      name: `Prev ${randomUUID().slice(0, 6)}`,
      source: { kind: 'empty' },
    });
    expect(created.statusCode, created.body).toBe(200);
    const projectId = created.json<CodeProject>().id;
    const port = await freePort();
    const set = await call('PUT', `/v1/projects/${projectId}/previews/live`, { port, command: DEV_SERVER });
    expect(set.statusCode, set.body).toBe(200);

    const services = t.built.services;
    const previews = previewsOf(services);
    const choices = choicesOf(services);
    if (previews === undefined || choices === undefined) throw new Error('the previews module did not start');
    await previews.wakeLive(projectId);
    expect(await loopbackListening(port)).toBe(true);

    // The real tool path: the folder's tool set over the real port into the real service.
    const principal = await localPrincipal(t.handle.db, new Date());
    const access = previewAccessFor(services, principal, previews, choices);
    const toolSet = createPreviewToolSet(access).create({
      ports: fakePorts({ model: scriptedModel([]) }),
      jsonSchemaOf: () => ({}),
    });
    const tool = toolSet.find((candidate) => candidate.name === 'preview_server');
    expect(tool).toBeDefined();
    const context = {
      session: { projectId, id: 's1' },
      signal: new AbortController().signal,
    } as unknown as AgentToolContext;

    // The full lap, stop: the process stops and the answer reads 'stopped'.
    const stopped = await tool?.execute(context, { action: 'stop' });
    expect(stopped).toMatchObject({ ok: true, value: { state: 'stopped', port } });
    expect(await loopbackListening(port)).toBe(false);

    // …and restart: the port answers again and reads 'running'.
    const restarted = await tool?.execute(context, { action: 'restart' });
    expect(restarted).toMatchObject({ ok: true, value: { state: 'running', port } });
    expect(await loopbackListening(port)).toBe(true);

    // Leave nothing running.
    await previews.stopLive(t.handle.db, principal, projectId);
    expect(await loopbackListening(port)).toBe(false);
  }, 180_000);

  it('a project with no live preview is refused with its reason, not a throw', async () => {
    const created = await call('POST', '/v1/code/projects', {
      name: `NoPrev ${randomUUID().slice(0, 6)}`,
      source: { kind: 'empty' },
    });
    const projectId = created.json<CodeProject>().id;
    const services = t.built.services;
    const previews = previewsOf(services);
    const choices = choicesOf(services);
    if (previews === undefined || choices === undefined) throw new Error('the previews module did not start');
    const principal = await localPrincipal(t.handle.db, new Date());
    const access = previewAccessFor(services, principal, previews, choices);
    const answer = await access.controlLive?.(projectId, 'stop', new AbortController().signal);
    expect(answer).toMatchObject({ ok: false });
    expect((answer as { message: string }).message).toMatch(/preview/i);
  }, 60_000);
});