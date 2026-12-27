/**
 * verify-app-link (L.19, the app's half of P.1; hub API 2.0). The real local engine (LOCAL_MODULES on SQLite, the
 * app-link routes through `app.inject`) against a stand-in hub on loopback that speaks 2.0 with the SDK's own
 * hub-side rules (./testing/stand-in-hub.ts):
 *
 *   §1  pairing with a one-time code; a used code is refused; the key is sealed, never stored plain
 *   §2  the device key persists across a relaunch (a second engine on the same app folder signs as the same install)
 *   §3  the stream's heartbeats keep it connected; a dropped or silent stream reconnects, backing off
 *   §4  every POST is signed and sequenced; the stand-in refuses a replay, a stale timestamp and an unsigned POST
 *   §5  the outbox is at-least-once across a hub restart, and the hub keeps each row id once (a lost receipt resends)
 *   §6  a hidden project is never offered (the project set, projects.list, projects.get)
 *   §7  unlink stops the stream and wipes the key and the waiting rows; nothing reconnects
 *   §8  a 1.x hub is refused at pairing and at the handshake
 *
 * Mutants (each must make its check fail): an unsigned POST accepted (the SDK verifier), a duplicate kept on retry
 * (the SDK row ledger), a hidden project offered (the app's project filter); plus claims ignored (two drains send one
 * row at once) and a stale timestamp accepted.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  appLinkVerifierChecks,
  APP_LINK_PATHS,
  linkRequestPayload,
  resetAppLinkVerifierChecks,
  signerFromKey,
  signLinkRequest,
  type AppLinkProject,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus, CodeProject } from '../../../src/api/contract/index.ts';
import { buildApp, migrationSources, type BuiltApp } from '../../core/app.ts';
import { loadConfig } from '../../core/config.ts';
import { createDb, type DbHandle } from '../../core/db/port.ts';
import { backoffMs } from '../../core/link/connector.ts';
import { drainLinkOutbox, linkOutboxSeams, pendingLinkRows, resetLinkOutboxSeams } from '../../core/link/outbox.ts';
import { LOCAL_MODULES } from '../index.ts';
import { openDeviceKey } from './key.ts';
import { appLinkDb, loadLink } from './repo.ts';
import { runnerFor } from './runner.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { enqueueAppLinkRow } from './service.ts';
import { StandInHub } from './testing/stand-in-hub.ts';

interface Engine {
  readonly built: BuiltApp;
  readonly handle: DbHandle;
  close(): Promise<void>;
}

async function launch(dir: string): Promise<Engine> {
  const file = join(dir, 'local.db');
  const handle = createDb({ url: file });
  await handle.migrate(migrationSources(LOCAL_MODULES));
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: `sqlite:${file}`,
    // In local mode SERVER_SECRET holds the app secret the vault gave this launch (L.2): the same folder, the same one.
    SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
    MAIL_DRIVER: 'memory',
    JOBS_ENABLED: 'false',
    RATE_LIMIT_PER_MINUTE: '0',
    RATE_LIMIT_AUTH_PER_MINUTE: '0',
    STORAGE_LOCAL_DIR: join(dir, 'storage'),
    PROJECTS_ROOT: join(dir, 'projects'),
    LLM_MODELS: 'fake/echo',
  });
  const built = buildApp({ config, database: handle, modules: LOCAL_MODULES });
  await built.app.ready();
  return {
    built,
    handle,
    async close() {
      await built.app.close();
      await handle.close();
    },
  };
}

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 8_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

describe('verify-app-link (L.19, hub API 2.0)', () => {
  let dir: string;
  let hub: StandInHub;
  let engine: Engine;
  const projects: CodeProject[] = [];
  const delays: number[] = [];
  let firstCode = '';

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  const call = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> => {
    const res = await engine.built.app.inject({
      method: method as 'GET',
      url,
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
    return { status: res.statusCode, json: (res.body === '' ? null : res.json()) as T };
  };
  const status = async () => (await call<AppLinkStatus>('GET', '/v1/app-link')).json;
  const services = () => engine.built.services;
  const installId = async () => (await loadLink(services().db))?.install_id ?? '';

  /** A request signed with the app's own device key, sent raw to the stand-in hub. */
  async function signedRaw(path: string, body: string, at = Date.now(), headersOverride: Record<string, string> = {}) {
    const link = await loadLink(services().db);
    if (link === undefined) throw new Error('not linked');
    const signer = signerFromKey(link.install_id, openDeviceKey(services(), link.install_id, link.private_key_sealed));
    const headers = { ...(await signLinkRequest(signer, { method: 'POST', path, body }, at)), ...headersOverride };
    return {
      headers,
      send: () =>
        fetch(`${hub.url}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body,
        }),
    };
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-'));
    appLinkSeams.reconnectDelayMs = (failures) => {
      delays.push(failures);
      return Math.min(40 * 2 ** (failures - 1), 400);
    };
    hub = new StandInHub({ heartbeatMs: 120 });
    await hub.start();
    engine = await launch(dir);
    for (const name of ['Alpha', 'Bravo', 'Secret plans']) {
      projects.push((await call<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).json);
    }
  });
  afterAll(async () => {
    resetAppLinkSeams();
    await engine.close();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    resetAppLinkVerifierChecks();
    resetLinkOutboxSeams();
  });

  // ── the checks (each one also run under its mutant below) ──

  async function checkUnsignedRefused() {
    const { headers } = await signedRaw(APP_LINK_PATHS.batches, '{}');
    const unsigned = { ...headers };
    delete (unsigned as Record<string, string | undefined>)['x-app-link-signature'];
    const res = await fetch(`${hub.url}${APP_LINK_PATHS.batches}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...unsigned },
      body: JSON.stringify({ seq: 999_999, sentAt: new Date().toISOString(), items: [] }),
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthorized');
  }

  async function checkStaleRefused() {
    const body = JSON.stringify({ seq: 999_998, sentAt: new Date().toISOString(), items: [] });
    const stale = await signedRaw(APP_LINK_PATHS.batches, body, Date.now() - 10 * 60_000);
    const res = await stale.send();
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('stale');
  }

  async function checkNoDuplicateOnRetry() {
    const before = new Set(hub.keptRowIds);
    for (let n = 0; n < 2; n += 1) {
      await enqueueAppLinkRow(services().db, {
        kind: 'spend',
        occurredAt: new Date(),
        payload: { usd: n, note: `retry-${String(Date.now())}-${String(n)}` },
        dedupeKey: `retry:${String(Date.now())}:${String(n)}`,
      });
    }
    hub.loseNextReceipt = true;
    await runnerFor(services()).drain();
    const id = await installId();
    expect(await pendingLinkRows(services().db, id)).toBe(2); // the receipt was lost: still pending here
    await runnerFor(services()).drain();
    expect(await pendingLinkRows(services().db, id)).toBe(0);
    const fresh = hub.keptRowIds.filter((rowId) => !before.has(rowId));
    expect(fresh).toHaveLength(2);
    for (const rowId of fresh) expect(hub.receivedRowIds.filter((seen) => seen === rowId)).toHaveLength(2);
    expect(new Set(hub.keptRowIds).size).toBe(hub.keptRowIds.length);
  }

  async function checkHiddenNotOffered() {
    const hidden = projects[2];
    if (hidden === undefined) throw new Error('no project');
    const res = await call('PATCH', `/v1/app-link/projects/${hidden.id}`, { visible: false });
    expect(res.status).toBe(200);
    await until('the hub hears the new project set', () => hub.projects?.length === 2, 3_000);
    expect(hub.projects?.map((project) => project.name)).toEqual(['Alpha', 'Bravo']);
    const listed = StandInHub.resultOf(await hub.ask({ op: 'projects.list' })) as unknown as AppLinkProject[];
    expect(listed.map((project) => project.id)).not.toContain(hidden.id);
    const got = await hub.ask({ op: 'projects.get', projectId: hidden.id });
    expect(got).toMatchObject({ type: 'reply', ok: false, error: { code: 'not_found' } });
    expect((await status()).visibleProjects).toBe(2);
  }

  // ── §1 ──
  it('§1 pairs with a one-time code; the key is sealed; a used code is refused', async () => {
    expect((await status()).state).toBe('unlinked');
    const code = hub.issueCode();
    firstCode = code;
    const paired = await call<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code, name: 'test pc' });
    expect(paired.status).toBe(200);
    expect(paired.json.hub?.name).toBe('Stand-in Hub');
    await until('connected', async () => (await status()).state === 'connected');
    const row = await loadLink(services().db);
    expect(row?.private_key_sealed.startsWith('v1.')).toBe(true);
    expect(hub.installs.get(row?.install_id ?? '')?.publicKey).toBe(row?.public_key);
    // The private half is nowhere in the row in the clear (a PKCS#8 Ed25519 key in base64url starts MC4C).
    expect(JSON.stringify(row)).not.toMatch(/MC4CAQAw/);
    await until('the project set arrived', () => hub.projects?.length === 3);
    // Linked already: a second pair is a conflict (after the unlink in §7, the used code is refused by the hub).
    expect((await call('POST', '/v1/app-link/pair', { hubUrl: hub.url, code })).status).toBe(409);
  });

  // ── §2 ──
  it('§2 the device key persists across a relaunch', async () => {
    const before = await installId();
    const opened = hub.streamsOpened.length;
    await engine.close();
    await until('the stream closed with the engine', () => hub.openStreams === 0);
    engine = await launch(dir);
    await until('connected after the relaunch', async () => (await status()).state === 'connected');
    expect(await installId()).toBe(before);
    expect(hub.installs.size).toBe(1);
    expect(hub.streamsOpened.length).toBe(opened + 1);
  });

  // ── §3 ──
  it('§3 heartbeats keep it connected; a dropped or silent stream reconnects with backoff', async () => {
    const opened = hub.streamsOpened.length;
    await new Promise((done) => setTimeout(done, 600)); // five heartbeats
    expect((await status()).state).toBe('connected');
    expect(hub.streamsOpened.length).toBe(opened);
    delays.length = 0;
    hub.dropStreams();
    await until('reconnected after a drop', () => hub.streamsOpened.length === opened + 1 && hub.openStreams === 1);
    expect(delays).toEqual([1]);
    hub.silent = true;
    await until('the silent stream was ended', () => hub.streamsOpened.length >= opened + 2, 5_000);
    hub.silent = false;
    await until('connected again', async () => (await status()).state === 'connected');
    // A hub that is down: each failed attempt waits longer (failures 1, 2, 3…), then it comes back.
    delays.length = 0;
    await hub.stop();
    await until('unreachable', async () => (await status()).state === 'unreachable');
    await new Promise((done) => setTimeout(done, 500));
    const sentBefore = hub.batches.length;
    await hub.start(Number(new URL(hub.url).port));
    await until('connected after the hub came back', async () => (await status()).state === 'connected');
    // 'connected' is set when the stream opens, before the first sync's project batch lands: wait for it, or it is
    // still in flight when §4 reads the hub's sequence and its own batch takes the seq §4 meant to send.
    await until('the first sync after reconnecting landed', () =>
      hub.batches.slice(sentBefore).some((batch) => batch.items.some((item) => item.type === 'projects')),
    );
    expect(delays.length).toBeGreaterThanOrEqual(3);
    expect(delays.slice(0, 3)).toEqual([1, 2, 3]);
    // The real schedule: doubling from 2 s, capped at 5 minutes, jittered 50–100 %.
    expect(backoffMs(1, () => 1)).toBe(2_000);
    expect(backoffMs(2, () => 1)).toBe(4_000);
    expect(backoffMs(30, () => 1)).toBe(300_000);
    expect(backoffMs(1, () => 0)).toBe(1_000);
  });

  // ── §4 ──
  it('§4 every POST is signed and sequenced; replay, stale and unsigned are refused', async () => {
    const id = await installId();
    const seqs = hub.batches.map((batch) => batch.seq);
    expect(seqs.length).toBeGreaterThan(2);
    for (let index = 1; index < seqs.length; index += 1) expect(seqs[index]).toBeGreaterThan(seqs[index - 1] ?? 0);
    expect(Number((await loadLink(services().db))?.up_seq)).toBe(seqs.at(-1));
    // A captured request sent twice: the second is a replay.
    const body = JSON.stringify({ seq: hub.sequencer.lastSeq(id) + 1, sentAt: new Date().toISOString(), items: [] });
    const captured = await signedRaw(APP_LINK_PATHS.batches, body);
    expect((await captured.send()).status).toBe(200);
    const replay = await captured.send();
    expect(replay.status).toBe(409);
    expect(((await replay.json()) as { error: { code: string } }).error.code).toBe('replayed');
    await checkStaleRefused();
    await checkUnsignedRefused();
    // An app whose seq fell behind (that raw batch moved the hub on) moves after the hub's and is accepted.
    const accepted = hub.batches.length;
    runnerFor(services()).kick('projects');
    await until('a batch after the out-of-order answer', () => hub.batches.length > accepted);
    expect(hub.refusals.some((refusal) => refusal.code === 'out-of-order')).toBe(true);
    // What the signature covers: the method, the path, the body digest (a moved body proves nothing).
    const payload = linkRequestPayload({
      method: 'post',
      path: '/app/batches',
      timestamp: 1,
      nonce: 'n',
      installId: 'i',
      bodyDigest: 'd',
    });
    expect(new TextDecoder().decode(payload)).toBe('app-link-request-v2\nPOST\n/app/batches\n1\nn\ni\nd');
  });

  // ── §5 ──
  it('§5 the outbox is at-least-once across a hub restart, each row id kept once', async () => {
    const id = await installId();
    await hub.stop();
    for (let n = 0; n < 3; n += 1) {
      expect(
        await enqueueAppLinkRow(services().db, {
          kind: 'audit',
          occurredAt: new Date(),
          payload: { n },
          dedupeKey: `restart:${String(n)}`,
        }),
      ).toBe(true);
    }
    // The producer retried: nothing more is kept.
    expect(
      await enqueueAppLinkRow(services().db, {
        kind: 'audit',
        occurredAt: new Date(),
        payload: {},
        dedupeKey: 'restart:0',
      }),
    ).toBe(false);
    expect(await pendingLinkRows(services().db, id)).toBe(3);
    await hub.start(Number(new URL(hub.url).port));
    await until('reconnected after the restart', async () => (await status()).state === 'connected');
    await until('the rows were delivered', async () => (await pendingLinkRows(services().db, id)) === 0);
    await checkNoDuplicateOnRetry();
  });

  it('§5b two drains at once never send one row twice (claims)', async () => {
    const id = await installId();
    const sent: string[] = [];
    await runnerFor(services()).stop();
    for (let n = 0; n < 4; n += 1) {
      await enqueueAppLinkRow(services().db, {
        kind: 'insight',
        occurredAt: new Date(),
        payload: { n },
        dedupeKey: `claim:${String(n)}:${String(Date.now())}`,
      });
    }
    const deliver = async (rows: readonly { id: string }[]) => {
      await new Promise((done) => setTimeout(done, 30));
      sent.push(...rows.map((row) => row.id));
      return rows.map((row) => row.id);
    };
    const options = { now: () => new Date() };
    await Promise.all([
      drainLinkOutbox(services().db, id, deliver, options),
      drainLinkOutbox(services().db, id, deliver, options),
    ]);
    expect(sent).toHaveLength(4);
    expect(new Set(sent).size).toBe(4);
    runnerFor(services()).start();
    await until('connected again', async () => (await status()).state === 'connected');
  });

  // ── §6 ──
  it('§6 a hidden project is not offered', async () => {
    await checkHiddenNotOffered();
    const listed = (await call<{ projects: { visible: boolean }[] }>('GET', '/v1/app-link/projects')).json.projects;
    expect(listed.map((entry) => entry.visible)).toEqual([true, true, false]);
  });

  // ── the mutants ──
  it('mutant: an unsigned POST accepted is caught', async () => {
    appLinkVerifierChecks.signatureValid = () => Promise.resolve(true);
    await expect(checkUnsignedRefused()).rejects.toThrow(/to be 401/);
  });

  it('mutant: a stale timestamp accepted is caught', async () => {
    appLinkVerifierChecks.timestampFresh = () => true;
    await expect(checkStaleRefused()).rejects.toThrow(/'out-of-order' to be 'stale'|to be 409/);
  });

  it('mutant: a duplicate kept on retry is caught', async () => {
    appLinkVerifierChecks.rowNew = () => true;
    await expect(checkNoDuplicateOnRetry()).rejects.toThrow(/length of 2 but got 4/);
  });

  it('mutant: claims ignored (two drains send one row) is caught', async () => {
    linkOutboxSeams.respectClaims = () => false;
    await expect(
      (async () => {
        const id = await installId();
        const sent: string[] = [];
        await runnerFor(services()).stop();
        for (let n = 0; n < 4; n += 1) {
          await enqueueAppLinkRow(services().db, {
            kind: 'insight',
            occurredAt: new Date(),
            payload: { n },
            dedupeKey: `mclaim:${String(n)}:${String(Date.now())}`,
          });
        }
        const deliver = async (rows: readonly { id: string }[]) => {
          await new Promise((done) => setTimeout(done, 30));
          sent.push(...rows.map((row) => row.id));
          return rows.map((row) => row.id);
        };
        try {
          const options = { now: () => new Date() };
          await Promise.all([
            drainLinkOutbox(services().db, id, deliver, options),
            drainLinkOutbox(services().db, id, deliver, options),
          ]);
        } finally {
          runnerFor(services()).start();
        }
        expect(new Set(sent).size).toBe(sent.length);
      })(),
    ).rejects.toThrow(/expected 4 to be 8/);
    resetLinkOutboxSeams();
    await until('connected again', async () => (await status()).state === 'connected');
  });

  it('mutant: a hidden project offered is caught', async () => {
    // Show it again first, so the check starts from the same place.
    const hidden = projects[2];
    if (hidden === undefined) throw new Error('no project');
    await call('PATCH', `/v1/app-link/projects/${hidden.id}`, { visible: true });
    await until('three again', () => hub.projects?.length === 3);
    appLinkSeams.honourHidden = () => false;
    await expect(checkHiddenNotOffered()).rejects.toThrow(/the hub hears the new project set/);
    appLinkSeams.honourHidden = () => true;
  });

  // ── §7 ──
  it('§7 unlink stops the stream and wipes the key; nothing reconnects', async () => {
    const id = await installId();
    // A row still waiting when the person unlinks (the runner paused so it stays pending).
    await runnerFor(services()).stop();
    await enqueueAppLinkRow(services().db, {
      kind: 'audit',
      occurredAt: new Date(),
      payload: {},
      dedupeKey: 'left-behind',
    });
    expect(await pendingLinkRows(services().db, id)).toBe(1);
    const res = await call<AppLinkStatus>('DELETE', '/v1/app-link');
    expect(res.status).toBe(200);
    expect(res.json.state).toBe('unlinked');
    expect(hub.openStreams).toBe(0);
    expect(hub.unlinked).toContain(id);
    expect(await loadLink(services().db)).toBeUndefined();
    expect(await appLinkDb(services().db).selectFrom('link_outbox').select('id').execute()).toEqual([]);
    const opened = hub.streamsOpened.length;
    await new Promise((done) => setTimeout(done, 500));
    expect(hub.streamsOpened.length).toBe(opened);
    expect((await status()).state).toBe('unlinked');
    // The code it paired with was used: it cannot pair again.
    const reuse = await call<{ error: { message: string } }>('POST', '/v1/app-link/pair', {
      hubUrl: hub.url,
      code: firstCode,
    });
    expect(reuse.status).toBe(409);
    expect(reuse.json.error.message).toMatch(/unknown, used or expired/);
  });

  // ── §8 ──
  it('§8 a 1.x hub is refused at pairing and at the handshake', async () => {
    const old = new StandInHub({ apiVersion: '1.1' });
    await old.start();
    try {
      const refused = await call<{ error: { code: string; message: string } }>('POST', '/v1/app-link/pair', {
        hubUrl: old.url,
        code: old.issueCode(),
      });
      expect(refused.status).toBe(409);
      expect(refused.json.error.message).toMatch(/1\.1/);
      expect(await loadLink(services().db)).toBeUndefined();
      // Linked to a 2.0 hub that then answers as 1.x: the link stops (incompatible), no stream, no retry.
      const code = hub.issueCode();
      expect((await call('POST', '/v1/app-link/pair', { hubUrl: hub.url, code })).status).toBe(200);
      await until('connected', async () => (await status()).state === 'connected');
      hub.apiVersion = '1.1';
      const opened = hub.streamsOpened.length;
      hub.dropStreams();
      await until('incompatible', async () => (await status()).problem === 'incompatible');
      await new Promise((done) => setTimeout(done, 400));
      expect(hub.streamsOpened.length).toBe(opened);
      expect((await status()).state).toBe('unreachable');
    } finally {
      hub.apiVersion = '2.0';
      await old.stop();
    }
  });
});
