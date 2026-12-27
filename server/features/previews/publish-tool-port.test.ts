/**
 * The `publish_build` freeze (apphost, 2026-11-25): the previews tool port ran each call inside a transaction while
 * PreviewService read and wrote the app's own handle, so on SQLite's one connection the publish waited for itself and
 * every request queued behind it. Here the agent's tool port publishes through the REAL in-process engine (SQLite, all
 * local modules) and must answer in time, with the engine still answering after it.
 *
 * Negative control: the tool port as it was (`withTenant(app.db, …, (trx) => publish(trx, …))`, reproduced below with
 * the old service shape: a root-handle read, then a root-handle write, inside the transaction). Since 2026-11-25 the
 * read is answered at once by a read connection (and reported: it misses the transaction's own writes), and the write
 * is refused at once by the guard (server/core/db/connection-guard.ts); without either it is the hang, which `within`
 * turns into a failed assertion.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { transaction } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { previewAccessFor } from './access-port.ts';
import { choicesOf, previewsOf } from './module.ts';
import { previewsDb } from './repo.ts';

const PAGE = '<!doctype html><html><head><title>Hello</title></head><body><h1>published</h1></body></html>';
const IN_TIME_MS = 8_000;
const signal = new AbortController().signal;

/** `work`'s outcome, or 'timed out' after `ms`: a hang becomes a failed assertion, never a stuck run. */
async function within<T>(ms: number, work: Promise<T>): Promise<T | 'timed out'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'timed out'>((resolve) => {
    timer = setTimeout(() => {
      resolve('timed out');
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

describe('publish_build through the tool port, on SQLite (2026-11-25 freeze)', () => {
  let t: TestServer;
  let projectId: string;

  beforeAll(async () => {
    t = await testServer();
    const created = await t.request('POST', '/v1/code/projects', {
      body: { name: 'Publish', source: { kind: 'empty' } },
    });
    expect(created.statusCode, created.body).toBe(200);
    projectId = created.json<{ id: string }>().id;
    const principal = await localPrincipal(t.handle.db, new Date());
    const project = await openForCode(t.handle.db, t.built.services, principal, projectId, 'read');
    // The build lands in the project folder on disk, as a build tool writes it.
    const folder = project.dir;
    mkdirSync(join(folder, 'dist'), { recursive: true });
    writeFileSync(join(folder, 'dist', 'index.html'), PAGE);
  });
  afterAll(async () => {
    await t.close();
  });

  function port() {
    const services = t.built.services;
    const previews = previewsOf(services);
    const choices = choicesOf(services);
    if (previews === undefined || choices === undefined) throw new Error('the previews module did not start');
    return { services, previews, choices };
  }

  it('publishes, lists and publishes again, each in time, and the engine keeps answering', async () => {
    const { services, previews, choices } = port();
    const principal = await localPrincipal(t.handle.db, new Date());
    const access = previewAccessFor(services, principal, previews, choices);
    const input = { pageId: null, dir: 'dist', name: 'Hello', note: null };
    const first = await within(IN_TIME_MS, access.publishBuild(projectId, input, signal));
    expect(first).not.toBe('timed out');
    if (first === 'timed out' || !first.ok) throw new Error(`publish failed: ${JSON.stringify(first)}`);
    expect(first.value.currentVersion).toBe(1);
    const again = await within(
      IN_TIME_MS,
      access.publishBuild(projectId, { ...input, pageId: first.value.pageId, note: 'two' }, signal),
    );
    if (again === 'timed out' || !again.ok) throw new Error(`second publish failed: ${JSON.stringify(again)}`);
    expect(again.value.currentVersion).toBe(2);
    expect(again.value.versions.map((v) => v.version)).toEqual([2, 1]);
    const listed = await within(IN_TIME_MS, access.listBuilds(projectId, signal));
    if (listed === 'timed out' || !listed.ok) throw new Error(`list failed: ${JSON.stringify(listed)}`);
    expect(listed.value.map((page) => page.pageId)).toEqual([first.value.pageId]);
    // Another request is answered right after (nothing is left holding the connection).
    const health = await within(IN_TIME_MS, t.request('GET', `/v1/projects/${projectId}/previews`));
    expect(health).not.toBe('timed out');
    if (health !== 'timed out') expect(health.statusCode).toBe(200);
  });

  it('a publish handed a transaction uses it for every query (no root-handle read inside it)', async () => {
    const { previews } = port();
    const principal = await localPrincipal(t.handle.db, new Date());
    const page = await within(
      IN_TIME_MS,
      transaction(t.handle.db, (trx) =>
        previews.publish(trx, principal, projectId, {
          pageId: null,
          dir: 'dist',
          name: 'In a transaction',
          note: null,
        }),
      ),
    );
    expect(page).not.toBe('timed out');
    if (page !== 'timed out') expect(page.currentVersion).toBe(1);
    // setVersion and the share go through #pageForWork / #share on the caller's handle too.
    if (page === 'timed out') return;
    const rolled = await within(
      IN_TIME_MS,
      transaction(t.handle.db, (trx) => previews.setVersion(trx, principal, page.id, 1)),
    );
    expect(rolled).not.toBe('timed out');
    const shared = await within(
      IN_TIME_MS,
      transaction(t.handle.db, (trx) =>
        previews.setShare(trx, principal, { kind: 'page', pageId: page.id }, 'public', [], null),
      ),
    );
    expect(shared).not.toBe('timed out');
    if (shared !== 'timed out') expect(shared.mode).toBe('public');
  });

  it('negative control: the old shape (root-handle queries inside the tool call’s transaction) never hangs', async () => {
    const started = Date.now();
    const outcome = await within(
      IN_TIME_MS,
      transaction(t.handle.db, async (trx) => {
        await previewsDb(trx).selectFrom('preview_pages').select('id').execute();
        // What PreviewService.publish did with `this.#db` while the tool port's transaction was open: a read (answered
        // by a reader), then a write (refused at once: it would wait for this very transaction).
        await previewsDb(t.handle.db).selectFrom('preview_pages').select('id').execute();
        return previewsDb(t.handle.db).deleteFrom('preview_pages').where('id', '=', 'none').execute();
      }).catch((error: unknown) => error),
    );
    expect(outcome).toBeInstanceOf(HttpError);
    expect((outcome as HttpError).message).toMatch(/would wait on its own transaction/);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
