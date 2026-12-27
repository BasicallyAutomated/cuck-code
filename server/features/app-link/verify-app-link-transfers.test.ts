/**
 * verify-app-link-transfers (P.9 and P.14, the app's half). The real local engine as server/main.ts starts it
 * (`startServer(config, LOCAL_MODULES)`: MODE=local on SQLite, loopback, a launch token, jobs on) linked to the
 * stand-in hub with the plugin's two moves bolted on (./testing/transfers-hub.ts: chunked transfers, published builds,
 * staged imports), every call signed and verified like the rest:
 *
 *   §P1 P.9: the hub asks `builds.publish`; the app builds the project (a scripted build writing `dist/`), zips it with
 *       a relative asset base and sends it as a 2.0 transfer of pieces (here 4 KiB, never over 8 MiB); the hub reads the
 *       zip whole: every file byte-identical except the pages, whose root-absolute asset paths became relative
 *   §P2 the app's own Publish to AutoHUB action (`POST /v1/app-link/projects/:id/publish`) asks the hub for the request
 *       first, then the same build travels; a project with no build and a hidden project are refused
 *   §P3 P.14: the hub asks `imports.fromHub` for a staged folder of three files (one of three pieces); the imports
 *       module takes the `hub` source, the project holds the files byte for byte, and the hub is told it landed
 *   §P4 a broken piece (cut short) and a failed piece (503) are fetched again and the import still lands whole
 *   §P5 a file whose bytes arrive changed is refused (checksum) and the hub is told it failed; no half project
 *
 *   §P6 P.9 through the real local sandbox (bubblewrap; LOCAL_SANDBOX on): a static project's `npm run build` and one
 *       with preinstalled dependencies publish; the build proves it has no network (it cannot reach the hub's port);
 *       progress (phase, pieces) is a row the Publish dialog reads
 *   §P7 a failing build, and one that needs `npm install`, are reported to the hub as failed with the reason (the hub
 *       does not wait for the request to expire)
 *   §P8 outcomes live in SQLite: after a relaunch of the engine (main.ts's `startServer` on the same database) a
 *       delivered publish and an imported hub import still answer, a publish the relaunch cut short is failed and the
 *       hub told, and the same ids asked again answer what is there (no second build, no second import)
 *
 *   §P9 cc270: a build of ~120 MiB (over the old 50 MB cap) is zipped to disk and streamed up a piece at a time:
 *       every file arrives byte-identical, and the engine's peak RSS above its starting point stays under BIG_BOUND
 *       while it builds, packs and sends (negative control: the zip read whole, the pre-cc270 way, goes over it)
 *   §P10 a site over 512 MiB is refused as `too-large` before anything is packed or sent (no transfer opened)
 *   §P11 the hub's storage-limit refusal comes back by name (`business-storage-limit`, with its numbers) in the
 *        progress the Publish dialog reads
 *   §P12 a project made on this computer reaches the hub's project set at once (no reconnect, no `projects.list`)
 *   §P13 a project landing from a hub import (`imports.fromHub`) is sent in the project set when the import finishes
 *   §P14 "build with network": a build that needs `npm install` is refused unless THIS publish opted in; opted in, the
 *        install runs once with egress to the npm registries alone (the project's and the organization's blocks
 *        removed; every registry blocked is `network-refused`) and the build after it has no network again
 *        (the install itself is scripted: no real registry is reachable offline)
 *
 * Mutants, each caught by its check: asset paths left root-absolute (§P1), file checksums not checked (§P5), a broken
 * piece never fetched again (§P4), a failed build not reported (§P7, the old expiry path), outcomes kept in a database
 * a relaunch loses, i.e. memory only (§P8), the whole zip buffered (§P9), no kick on create (§P12), no kick when an import lands (§P13), an install without the opt-in (§P14).
 */
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Kysely } from 'kysely';
import type { AppLinkPublishState, AppLinkStatus, CodeProject } from '../../../src/api/contract/index.ts';
import { loadConfig, type ServerConfig } from '../../core/config.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { createDb } from '../../core/db/port.ts';
import { migrationSources } from '../../core/app.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sandboxChoice } from '../sessions/local-sandbox.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';
import { TransfersHub } from './testing/transfers-hub.ts';
import { BuildRefusal, installEgress } from './transfers/build.ts';
import { BUILD_MAX_ZIP_BYTES, publishStatus } from './transfers/publish.ts';
import { resetTransferSeams, transferSeams } from './transfers/seams.ts';

const TOKEN = randomBytes(24).toString('hex');
const PIECE = 4096;

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

/** The check must fail (the mutant is caught): it throws, or an expectation in it does. */
async function caught(check: () => Promise<void>): Promise<void> {
  let failed = false;
  try {
    await check();
  } catch {
    failed = true;
  }
  expect(failed, 'the mutant went unnoticed').toBe(true);
}

describe('verify-app-link-transfers (P.9, P.14: the two big moves)', () => {
  let dir: string;
  let hub: StandInHub;
  let tx: TransfersHub;
  let server: RunningServer;
  let config: ServerConfig;
  let site: CodeProject;
  let bare: CodeProject;
  let hidden: CodeProject;
  let installId: string;
  const binary = randomBytes(10_000);
  const INDEX = '<!doctype html><link rel="stylesheet" href="/assets/style.css"><script src="/assets/app.js"></script>';
  const GUIDE =
    '<a href="/index.html">home</a><img src="/assets/logo.bin"><a href="https://example.com/x">out</a><a href="//cdn.example/y">cdn</a>';
  const CSS = 'body{background:url(/assets/logo.bin)} a{background:url("https://example.com/z.png")}';

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  async function local<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const res = await fetch(`${server.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, json: (text === '' ? null : JSON.parse(text)) as T };
  }
  const status = async () => (await local<AppLinkStatus>('GET', '/v1/app-link')).json;

  async function ask(request: Record<string, unknown>): Promise<{ ok: boolean; code: string | null; result: unknown }> {
    const reply = await hub.ask(request as never, 10_000);
    if (reply.type !== 'reply') throw new Error('not a reply');
    return reply.ok
      ? { ok: true, code: null, result: reply.result }
      : { ok: false, code: reply.error.code, result: null };
  }

  const folderOf = async (project: CodeProject) => (await folderOfProject(server.built.services, project.id)) ?? '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-transfers-'));
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({
      apiVersion: '2.1',
      heartbeatMs: 150,
      capabilities: ['projects', 'sessions', 'machines', 'files', 'rows', 'transfers', 'api', 'events'],
    });
    await hub.start();
    tx = new TransfersHub(hub, join(dir, 'hub'));
    config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: TOKEN,
      DATABASE_URL: `sqlite:${join(dir, 'local.db')}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'true',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'on',
    });
    server = await startServer(config, LOCAL_MODULES);
    setSessionHosting(server.built.services, {
      model: () => {
        throw new Error('no model in this proof');
      },
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
    const make = async (name: string) =>
      (await local<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).json;
    site = await make('Site');
    bare = await make('Bare');
    hidden = await make('Hidden');
    expect((await local('PATCH', `/v1/app-link/projects/${hidden.id}`, { visible: false })).status).toBe(200);
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await until('connected', async () => (await status()).state === 'connected' && hub.openStreams === 1);
    installId = tx.installIds[0] ?? '';
  }, 60_000);

  const scriptedBuild = (): void => {
    Object.assign(transferSeams, {
      build: async ({ dir: projectFolder }: { dir: string }) => {
        const out = join(projectFolder, 'dist');
        await mkdir(join(out, 'assets'), { recursive: true });
        await mkdir(join(out, 'docs'), { recursive: true });
        await writeFile(join(out, 'index.html'), INDEX);
        await writeFile(join(out, 'docs', 'guide.html'), GUIDE);
        await writeFile(join(out, 'assets', 'app.js'), 'console.log("app");\n'.repeat(50));
        await writeFile(join(out, 'assets', 'style.css'), CSS);
        await writeFile(join(out, 'assets', 'logo.bin'), binary);
        return { outDir: out };
      },
    });
  };

  afterAll(async () => {
    resetAppLinkSeams();
    resetTransferSeams();
    setSessionHosting(server.built.services, null);
    await server.stop();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    const delay = appLinkSeams.reconnectDelayMs;
    resetAppLinkSeams();
    appLinkSeams.reconnectDelayMs = delay;
    resetTransferSeams();
  });

  // ── §P1, §P2: P.9 ──

  async function checkBuilt(index: number): Promise<void> {
    await until('the hub holds the build', () => tx.builds.length > index);
    const build = tx.builds[index];
    if (build === undefined) throw new Error('no build');
    const files = build.files;
    expect([...files.keys()].sort()).toEqual([
      'assets/app.js',
      'assets/logo.bin',
      'assets/style.css',
      'docs/guide.html',
      'index.html',
    ]);
    // Byte for byte where nothing was rewritten.
    expect(files.get('assets/logo.bin')?.equals(binary)).toBe(true);
    expect(files.get('assets/app.js')?.toString('utf8')).toBe('console.log("app");\n'.repeat(50));
    // A relative asset base: the root page and a page one folder down, a stylesheet in a folder; full and
    // protocol-relative URLs are left alone.
    expect(files.get('index.html')?.toString('utf8')).toBe(
      '<!doctype html><link rel="stylesheet" href="./assets/style.css"><script src="./assets/app.js"></script>',
    );
    expect(files.get('docs/guide.html')?.toString('utf8')).toBe(
      '<a href="../index.html">home</a><img src="../assets/logo.bin"><a href="https://example.com/x">out</a><a href="//cdn.example/y">cdn</a>',
    );
    expect(files.get('assets/style.css')?.toString('utf8')).toBe(
      'body{background:url(../assets/logo.bin)} a{background:url("https://example.com/z.png")}',
    );
    // It travelled in pieces of at most 4 KiB (the hub's ask), over 8 MiB never.
    expect(build.pieces).toBe(Math.ceil(build.zipBytes / PIECE));
    expect(build.pieces).toBeGreaterThanOrEqual(3);
    expect(tx.largestBody).toBeLessThanOrEqual(8 * 1024 * 1024);
  }

  it('P1: the hub asks, the app builds, zips with a relative asset base and sends it in pieces', async () => {
    scriptedBuild();
    const publishId = tx.openPublish(installId, site.id, 'Site demo');
    const reply = await ask({
      op: 'builds.publish',
      publishId,
      projectId: site.id,
      title: 'Site demo',
      maxBytes: 50 * 1024 * 1024,
      pieceBytes: PIECE,
    });
    expect(reply).toMatchObject({ ok: true, result: { publishId, accepted: true } });
    await checkBuilt(0);
    await until(
      'the app knows it delivered',
      async () => (await publishStatus(server.built.services, publishId))?.state === 'delivered',
    );
  });

  it('P1 mutant: asset paths left root-absolute are caught', async () => {
    transferSeams.relativeAssetBase = () => false;
    scriptedBuild();
    const before = tx.builds.length;
    const publishId = tx.openPublish(installId, site.id, 'Mutant');
    await ask({
      op: 'builds.publish',
      publishId,
      projectId: site.id,
      title: 'Mutant',
      maxBytes: 50 * 1024 * 1024,
      pieceBytes: PIECE,
    });
    await caught(() => checkBuilt(before));
  });

  it('P2: Publish to AutoHUB from the app; no build and a hidden project are refused', async () => {
    scriptedBuild();
    const before = tx.builds.length;
    const published = await local<{ publishId: string; buildId: string; version: number; url: string }>(
      'POST',
      `/v1/app-link/projects/${site.id}/publish`,
      { title: 'From the app' },
    );
    expect(published.status, JSON.stringify(published.json)).toBe(200);
    expect(tx.builds.length).toBe(before + 1);
    expect(tx.builds.at(-1)?.buildId).toBe(published.json.buildId);
    expect(published.json.url).toContain(published.json.buildId);
    // A project with no build script and no index.html: the real command runner refuses, and says why.
    resetTransferSeams();
    const asked = tx.openPublish(installId, bare.id, 'Nothing');
    const accepted = await ask({
      op: 'builds.publish',
      publishId: asked,
      projectId: bare.id,
      title: 'Nothing',
      maxBytes: 50 * 1024 * 1024,
      pieceBytes: PIECE,
    });
    expect(accepted.ok).toBe(true);
    await until(
      'the app records the refusal',
      async () => (await publishStatus(server.built.services, asked))?.state === 'failed',
    );
    expect(await publishStatus(server.built.services, asked)).toMatchObject({ state: 'failed', code: 'no-build' });
    await until('the hub is told', () => tx.failedBuilds.has(asked));
    expect(tx.failedBuilds.get(asked)?.code).toBe('no-build');
    // A plain static project (an index.html at its root) is taken as it is by the real runner.
    await mkdir(await folderOf(bare), { recursive: true });
    await writeFile(join(await folderOf(bare), 'index.html'), '<h1 data-x="1">static</h1><img src="/pic.png">');
    await writeFile(join(await folderOf(bare), 'pic.png'), binary.subarray(0, 100));
    const staticId = tx.openPublish(installId, bare.id, 'Static');
    const count = tx.builds.length;
    await ask({
      op: 'builds.publish',
      publishId: staticId,
      projectId: bare.id,
      title: 'Static',
      maxBytes: 50 * 1024 * 1024,
      pieceBytes: PIECE,
    });
    await until('the static site arrived', () => tx.builds.length > count);
    expect(tx.builds.at(-1)?.files.get('index.html')?.toString('utf8')).toBe(
      '<h1 data-x="1">static</h1><img src="./pic.png">',
    );
    // A hidden project is `not_found` before anything is built.
    const refused = await ask({
      op: 'builds.publish',
      publishId: randomUUID(),
      projectId: hidden.id,
      title: 'Hidden',
      maxBytes: 1_000_000,
      pieceBytes: PIECE,
    });
    expect(refused).toMatchObject({ ok: false, code: 'not_found' });
    expect(BuildRefusal.name).toBe('BuildRefusal');
  });

  it('P2b: the hub asks which organization; the refusal is kept with the choice, and the pick publishes there', async () => {
    scriptedBuild();
    const organizations = [
      { id: 'biz-home', name: 'Home' },
      { id: 'biz-studio', name: 'Studio' },
    ];
    tx.publishOrganizations = organizations;
    try {
      const refused = await local<{ error: { message: string } }>('POST', `/v1/app-link/projects/${site.id}/publish`, {
        title: 'Which one?',
      });
      expect(refused.status).toBe(409);
      expect(refused.json.error.message).toContain('several organizations');
      // The dialog's progress says why and offers the organizations (not a bare "unauthorized").
      const kept = await local<AppLinkPublishState>('GET', `/v1/app-link/projects/${site.id}/publish`);
      expect(kept.json.publish).toMatchObject({ state: 'failed', code: 'choose-organization', organizations });
      // Picking one publishes into it.
      const before = tx.builds.length;
      const published = await local<{ publishId: string; buildId: string }>(
        'POST',
        `/v1/app-link/projects/${site.id}/publish`,
        { title: 'Which one?', businessId: 'biz-studio' },
      );
      expect(published.status, JSON.stringify(published.json)).toBe(200);
      expect(tx.publishBusiness.get(published.json.publishId)).toBe('biz-studio');
      expect(tx.builds.length).toBe(before + 1);
      const after = await local<AppLinkPublishState>('GET', `/v1/app-link/projects/${site.id}/publish`);
      expect(after.json.publish).toMatchObject({ state: 'delivered' });
      // An organization the hub does not offer is refused as such, with its own reason.
      const wrong = await local('POST', `/v1/app-link/projects/${site.id}/publish`, {
        title: 'Which one?',
        businessId: 'biz-elsewhere',
      });
      expect(wrong.status).toBe(409);
      const notMember = await local<AppLinkPublishState>('GET', `/v1/app-link/projects/${site.id}/publish`);
      expect(notMember.json.publish).toMatchObject({ state: 'failed', code: 'not-a-member' });
    } finally {
      tx.publishOrganizations = null;
    }
  });

  // ── §P3, §P4, §P5: P.14 ──

  const files = [
    { path: 'src/main.txt', bytes: Buffer.from('hello from the drive\n'.repeat(120)) }, // 2,520 bytes: three pieces of 1 KiB
    { path: 'README.md', bytes: Buffer.from('# a project from the network drive\n') },
    { path: 'docs/notes/todo.txt', bytes: Buffer.from('one\ntwo\nthree\n') },
  ];

  async function runImport(name: string): Promise<{
    importId: string;
    localImportId: string;
    done: { ok: boolean; appProjectId?: string; reason?: string };
  }> {
    const importId = tx.stageImport(installId, name, files, 1024);
    const reply = await ask({
      op: 'imports.fromHub',
      importId,
      name,
      files: files.length,
      bytes: files.reduce((n, f) => n + f.bytes.length, 0),
    });
    expect(reply).toMatchObject({ ok: true, result: { importId, accepted: true } });
    await until('the hub is told how it ended', () => tx.importDone.has(importId), 60_000);
    const localImportId = String((reply.result as { localImportId?: unknown }).localImportId);
    return { importId, localImportId, done: tx.importDone.get(importId) ?? { ok: false } };
  }

  async function checkLanded(appProjectId: string | undefined): Promise<void> {
    expect(appProjectId).toBeTruthy();
    for (const file of files) {
      const read = await local<{ content: string }>(
        'GET',
        `/v1/code/projects/${appProjectId ?? ''}/file?path=${encodeURIComponent(file.path)}`,
      );
      expect(read.status, file.path).toBe(200);
      expect(read.json.content, file.path).toBe(file.bytes.toString('utf8'));
    }
  }

  it('P3: a staged folder of three files (one of three pieces) lands in the imports module', async () => {
    const { importId, done } = await runImport('From the drive');
    expect(done.ok, done.reason).toBe(true);
    await checkLanded(done.appProjectId);
    expect(tx.pieceLog.filter((p) => p.importId === importId && p.index === 0).map((p) => p.piece)).toEqual([0, 1, 2]);
    expect(tx.largestBody).toBeLessThanOrEqual(8 * 1024 * 1024);
    // The imports module holds it as a hub source.
    const jobs = await local<{ data: { items: { sourceKind: string; projectId: string | null }[] }[] }>(
      'GET',
      '/v1/code/imports?limit=50',
    );
    expect(jobs.status, JSON.stringify(jobs.json).slice(0, 300)).toBe(200);
    expect(
      jobs.json.data.some((job) =>
        job.items.some((item) => item.sourceKind === 'hub' && item.projectId === done.appProjectId),
      ),
    ).toBe(true);
  });

  async function checkRetried(): Promise<void> {
    transferSeams.pieceRetryDelayMs = () => 10;
    tx.shortNextPiece = { index: 0, piece: 1 };
    tx.failNextPiece = { index: 1, piece: 0 };
    const { importId, done } = await runImport('Retried');
    expect(done.ok, done.reason).toBe(true);
    await checkLanded(done.appProjectId);
    const of = (index: number, piece: number) =>
      tx.pieceLog.filter((p) => p.importId === importId && p.index === index && p.piece === piece);
    expect(of(0, 1).length, 'the cut-short piece was asked for again').toBe(2);
    expect(
      of(1, 0).map((p) => p.status),
      'the failed piece was asked for again',
    ).toEqual([503, 200]);
  }

  it('P4: a broken piece and a failed piece are fetched again and the import lands whole', async () => {
    await checkRetried();
  });

  it('P4 mutant: a broken piece never fetched again is caught', async () => {
    transferSeams.pieceTries = () => 1;
    await caught(checkRetried);
  });

  async function checkRefused(): Promise<void> {
    tx.corruptFile = 0;
    const { done } = await runImport('Corrupt');
    tx.corruptFile = null;
    expect(done.ok).toBe(false);
    expect(done.reason).toMatch(/checksum/);
    expect(done.appProjectId).toBeUndefined();
  }

  it('P5: a file that arrives changed is refused by its checksum and the hub is told', async () => {
    await checkRefused();
  });

  it('P5 mutant: file checksums not checked are caught', async () => {
    transferSeams.checkFileDigests = () => false;
    await caught(checkRefused);
    tx.corruptFile = null;
  });

  // ── §P6, §P7, §P8: the real sandbox, failed builds, outcomes that outlive the process ──

  const publishAsk = async (projectId: string, title: string) => {
    const publishId = tx.openPublish(installId, projectId, title);
    const reply = await ask({
      op: 'builds.publish',
      publishId,
      projectId,
      title,
      maxBytes: 50 * 1024 * 1024,
      pieceBytes: PIECE,
    });
    expect(reply.ok, JSON.stringify(reply)).toBe(true);
    return publishId;
  };
  const settled = (publishId: string) =>
    until(
      `publish ${publishId} ends`,
      async () => (await publishStatus(server.built.services, publishId))?.state !== 'building',
    );
  const made = async (name: string, files: Record<string, string>) => {
    const project = (await local<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).json;
    const root = await folderOf(project);
    for (const [file, content] of Object.entries(files)) {
      await mkdir(join(root, file, '..'), { recursive: true });
      await writeFile(join(root, file), content);
    }
    return project;
  };
  /** The build script: reaches for the hub's port (the sandbox has no network, so it must fail), then writes dist/. */
  const buildScript = (extra: string) =>
    `const net = require('node:net'); const fs = require('node:fs');
const port = ${new URL(hub.url).port};
const s = net.connect({ port, host: '127.0.0.1' });
const done = (reached) => {
  fs.mkdirSync('dist', { recursive: true });
  fs.writeFileSync('dist/index.html', '<p>' + (reached ? 'network' : 'isolated') + '</p><script src="/app.js"></script>' + ${extra});
  fs.writeFileSync('dist/app.js', 'console.log(1)');
  process.exit(0);
};
s.on('connect', () => done(true));
s.on('error', () => done(false));
setTimeout(() => done(false), 4000);
`;

  it('P6: a real npm build runs in the bubblewrap sandbox (no network), progress is kept, the site publishes', async () => {
    const choice = await sandboxChoice('on');
    expect(choice.kind, 'this rig must be able to make a bubblewrap namespace (run it on the Linux build host)').toBe(
      'sandboxed',
    );
    const project = await made('Real build', {
      'package.json': JSON.stringify({ name: 'real', scripts: { build: 'node build.js' } }),
      'build.js': buildScript("''"),
    });
    const before = tx.builds.length;
    const publishId = await publishAsk(project.id, 'Real build');
    await until('the build arrived', () => tx.builds.length > before, 60_000);
    const index = tx.builds.at(-1)?.files.get('index.html')?.toString('utf8') ?? '';
    expect(index, 'the sandboxed build reached the network').toContain('<p>isolated</p>');
    expect(index).toContain('src="./app.js"');
    await settled(publishId);
    expect(await publishStatus(server.built.services, publishId)).toMatchObject({ state: 'delivered' });
    // Progress is a row the dialog reads: the newest publish of the project, its pieces counted.
    const progress = await local<{ publish: { state: string; phase: string } | null }>(
      'GET',
      `/v1/app-link/projects/${project.id}/publish`,
    );
    expect(progress.json.publish).toMatchObject({ state: 'delivered', phase: 'done' });
  }, 90_000);

  it('P6: a project with preinstalled dependencies builds in the sandbox from its own node_modules', async () => {
    const project = await made('With deps', {
      'package.json': JSON.stringify({
        name: 'deps',
        dependencies: { 'tiny-dep': '1.0.0' },
        scripts: { build: 'node build.js' },
      }),
      'node_modules/tiny-dep/package.json': JSON.stringify({ name: 'tiny-dep', version: '1.0.0', main: 'index.js' }),
      'node_modules/tiny-dep/index.js': "module.exports = 'from-the-dependency';",
      'build.js': buildScript("require('tiny-dep')"),
    });
    const before = tx.builds.length;
    await publishAsk(project.id, 'With deps');
    await until('the build arrived', () => tx.builds.length > before, 60_000);
    const index = tx.builds.at(-1)?.files.get('index.html')?.toString('utf8') ?? '';
    expect(index).toContain('from-the-dependency');
    expect(index).toContain('<p>isolated</p>');
  }, 90_000);

  async function checkFailureReported(): Promise<void> {
    const failing = await made('Failing', {
      'package.json': JSON.stringify({
        name: 'fail',
        scripts: { build: 'node -e "console.error(\'boom\'); process.exit(3)"' },
      }),
    });
    const id = await publishAsk(failing.id, 'Failing');
    await settled(id);
    expect(await publishStatus(server.built.services, id)).toMatchObject({ state: 'failed', code: 'build-failed' });
    await until('the hub is told the build failed', () => tx.failedBuilds.has(id), 5_000);
    expect(tx.failedBuilds.get(id)).toMatchObject({ code: 'build-failed' });
    expect(tx.failedBuilds.get(id)?.message).toContain('boom');
  }

  it('P7: a failing build is reported to the hub as failed, not left to expire', async () => {
    await checkFailureReported();
  });

  it('P7 mutant: a failed build not reported (the old expiry path) is caught', async () => {
    transferSeams.reportBuildFailure = () => false;
    await caught(checkFailureReported);
  });

  it('P7: a build that needs npm install says so, to the hub and in the progress the dialog reads', async () => {
    const project = await made('Needs install', {
      'package.json': JSON.stringify({
        name: 'needs',
        devDependencies: { 'not-installed': '1.0.0' },
        scripts: { build: 'node -e "require(\'not-installed\')"' },
      }),
    });
    const id = await publishAsk(project.id, 'Needs install');
    await settled(id);
    expect(await publishStatus(server.built.services, id)).toMatchObject({ state: 'failed', code: 'needs-install' });
    await until('the hub is told', () => tx.failedBuilds.has(id), 5_000);
    expect(tx.failedBuilds.get(id)?.message).toMatch(/npm install/);
    const progress = await local<{ publish: { state: string; code: string | null; message: string | null } }>(
      'GET',
      `/v1/app-link/projects/${project.id}/publish`,
    );
    expect(progress.json.publish).toMatchObject({ state: 'failed', code: 'needs-install' });
  }, 60_000);

  async function relaunch(): Promise<void> {
    setSessionHosting(server.built.services, null);
    await server.stop();
    server = await startServer(config, LOCAL_MODULES);
    await until('connected again', async () => (await status()).state === 'connected' && hub.openStreams === 1);
  }

  async function checkOutcomesSurvive(): Promise<void> {
    scriptedBuild();
    const before = tx.builds.length;
    const delivered = await publishAsk(site.id, 'Survives');
    await until('delivered', () => tx.builds.length > before);
    await settled(delivered);
    const wasBuild = await publishStatus(server.built.services, delivered);
    expect(wasBuild?.state).toBe('delivered');
    const imported = await runImport('Survives');
    expect(imported.done.ok, imported.done.reason).toBe(true);
    // A publish that is still building when the app stops: its build never ends.
    Object.assign(transferSeams, { build: () => new Promise(() => undefined) });
    const cut = await publishAsk(site.id, 'Cut short');
    await until('it is building', async () => (await publishStatus(server.built.services, cut))?.state === 'building');
    resetTransferSeams();

    await relaunch();

    // The delivered publish and the imported import answer the same, from the database.
    expect(await publishStatus(server.built.services, delivered)).toEqual(wasBuild);
    const buildsNow = tx.builds.length;
    const again = await ask({
      op: 'builds.publish',
      publishId: delivered,
      projectId: site.id,
      title: 'Survives',
      maxBytes: 50 * 1024 * 1024,
      pieceBytes: PIECE,
    });
    expect(again.ok).toBe(true);
    const jobsBefore = (await local<{ data: unknown[] }>('GET', '/v1/code/imports?limit=100')).json.data.length;
    const importAgain = await ask({
      op: 'imports.fromHub',
      importId: imported.importId,
      name: 'Survives',
      files: files.length,
      bytes: 1,
    });
    expect(importAgain).toMatchObject({ ok: true, result: { localImportId: imported.localImportId } });
    expect((await local<{ data: unknown[] }>('GET', '/v1/code/imports?limit=100')).json.data.length).toBe(jobsBefore);
    await new Promise((done) => setTimeout(done, 300));
    expect(tx.builds.length, 'no second build for the same publish').toBe(buildsNow);
    // The publish the relaunch cut short is failed, and the hub is told (it need not wait for the expiry).
    await until('the cut publish is failed', async () => {
      const state = await publishStatus(server.built.services, cut);
      return state?.state === 'failed';
    });
    expect(await publishStatus(server.built.services, cut)).toMatchObject({ code: 'interrupted' });
    await until('the hub is told it was interrupted', () => tx.failedBuilds.has(cut), 5_000);
    expect(tx.failedBuilds.get(cut)?.code).toBe('interrupted');
    setSessionHosting(server.built.services, {
      model: () => {
        throw new Error('no model in this proof');
      },
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
  }

  it('P8: outcomes live in SQLite: a relaunch still answers a publish and an import, and fails the cut one', async () => {
    await checkOutcomesSurvive();
  }, 120_000);

  it('P8 mutant: outcomes kept in memory only (lost with the process) are caught', async () => {
    const volatile = new WeakMap<object, Kysely<CoreTables>>();
    const migrating: Promise<unknown>[] = [];
    transferSeams.outcomeDb = (db) => {
      let memory = volatile.get(db);
      if (memory === undefined) {
        const handle = createDb({ url: ':memory:' });
        // The modules app-link's tables need (users, organisations, the coding workspace), not its own folder alone.
        migrating.push(handle.migrate(migrationSources(LOCAL_MODULES)));
        memory = handle.db;
        volatile.set(db, memory);
      }
      return memory;
    };
    // The memory database gets its tables before the first write (migration is synchronous underneath); a migration
    // that fails fails this test here, never as a rejection nobody awaits.
    await caught(checkOutcomesSurvive);
    await Promise.all(migrating);
    resetTransferSeams();
    setSessionHosting(server.built.services, {
      model: () => {
        throw new Error('no model in this proof');
      },
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
  }, 120_000);

  // ── §P9–§P12 (cc270): builds past 50 MB streamed, over 512 MiB refused, the storage limit named, the create kick ──

  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as (options?: { readonly type: 'minor' | 'major' }) => void;
  const MIB = 1024 * 1024;
  /** The most the engine's RSS may grow over its starting point while a ~120 MiB build is built, packed and sent. */
  const BIG_BOUND = 96 * MIB;
  /** The most the live ArrayBuffers (Buffers) may grow meanwhile: a few pieces, never the ~120 MiB build. */
  const BUFFERS_BOUND = 64 * MIB;
  const shaOfFile = async (file: string) => {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest('hex');
  };

  /**
   * A site of ~120 MiB of incompressible bytes (zips to more than 50 MB), made before anything is measured and by a
   * child process, so the bytes it took to make never count in this process's memory (nor linger in its allocator).
   */
  let bigSite: { dir: string; hashes: Map<string, string> } | null = null;
  async function makeBigSite(): Promise<{ dir: string; hashes: Map<string, string> }> {
    if (bigSite !== null) return bigSite;
    const out = join(dir, 'big-site');
    await mkdir(join(out, 'media'), { recursive: true });
    await writeFile(join(out, 'index.html'), '<video src="/media/clip.mp4"></video>');
    const maker = `const { randomBytes, createHash } = require('node:crypto'); const fs = require('node:fs');
const made = {};
for (const [file, mib] of [['media/big.bin', 100], ['media/clip.mp4', 20]]) {
  const hash = createHash('sha256'); const fd = fs.openSync(require('node:path').join(process.argv[1], file), 'w');
  for (let i = 0; i < mib; i += 1) { const chunk = randomBytes(1048576); hash.update(chunk); fs.writeSync(fd, chunk); }
  fs.closeSync(fd); made[file] = hash.digest('hex');
}
process.stdout.write(JSON.stringify(made));`;
    const made = await new Promise<string>((resolve, reject) =>
      execFile(process.execPath, ['-e', maker, out], (error, stdout) => {
        if (error) reject(new Error(error.message, { cause: error }));
        else resolve(stdout);
      }),
    );
    // media/big.bin: deflate tried, then stored; media/clip.mp4: stored without trying.
    bigSite = { dir: out, hashes: new Map(Object.entries(JSON.parse(made) as Record<string, string>)) };
    return bigSite;
  }

  /** Publishes the big site and checks it arrived whole; answers how far the engine's RSS rose over its start. */
  async function measureBigBuild(): Promise<{ rss: number; buffers: number }> {
    const big = await makeBigSite();
    Object.assign(transferSeams, { build: () => Promise.resolve({ outDir: big.dir }) });
    tx.readBuildFiles = false;
    const before = tx.builds.length;
    gc();
    const start = process.memoryUsage();
    let peak = start.rss;
    let peakBuffers = start.arrayBuffers;
    // Garbage is collected before every sample (young every 60 ms, all of it every 120 ms; a full collection at every
    // tick of 20 ms starves the publish): what is measured is what is still held, not what awaits collection.
    let ticks = 0;
    const sampler = setInterval(() => {
      ticks += 1;
      gc(ticks % 2 === 0 ? { type: 'major' } : { type: 'minor' });
      const usage = process.memoryUsage();
      peak = Math.max(peak, usage.rss);
      peakBuffers = Math.max(peakBuffers, usage.arrayBuffers);
    }, 60);
    try {
      const asked = tx.openPublish(installId, site.id, 'Big build');
      const reply = await ask({
        op: 'builds.publish',
        publishId: asked,
        projectId: site.id,
        title: 'Big build',
        maxBytes: BUILD_MAX_ZIP_BYTES,
        pieceBytes: MIB,
      });
      expect(reply.ok, JSON.stringify(reply)).toBe(true);
      await until('the big build arrived', () => tx.builds.length > before, 180_000);
      await settled(asked);
    } finally {
      clearInterval(sampler);
      tx.readBuildFiles = true;
    }
    const grew = { rss: peak - start.rss, buffers: peakBuffers - start.arrayBuffers };
    console.info(
      `P9: zip ${String(tx.builds.at(-1)?.zipBytes)} bytes in ${String(tx.builds.at(-1)?.pieces)} pieces; ` +
        `RSS ${(start.rss / MIB).toFixed(1)} → peak ${(peak / MIB).toFixed(1)} MiB, grew ${(grew.rss / MIB).toFixed(1)} ` +
        `(bound ${String(BIG_BOUND / MIB)}); ArrayBuffers grew ${(grew.buffers / MIB).toFixed(1)} MiB (bound ${String(BUFFERS_BOUND / MIB)})`,
    );
    const build = tx.builds.at(-1);
    if (build === undefined) throw new Error('no build');
    expect(build.zipBytes, 'over the old 50 MB cap').toBeGreaterThan(50 * 1000 * 1000);
    expect(build.pieces).toBe(Math.ceil(build.zipBytes / MIB));
    expect(tx.largestBody).toBeLessThanOrEqual(8 * MIB);
    for (const [file, hash] of big.hashes) expect(await shaOfFile(join(build.siteDir, file)), file).toBe(hash);
    expect(await readFile(join(build.siteDir, 'index.html'), 'utf8')).toBe('<video src="./media/clip.mp4"></video>');
    // The zip waited on disk, and is gone now that the publish ended.
    expect(await readdir(join(config.STORAGE_LOCAL_DIR, 'app-link-outgoing'))).toEqual([]);
    return grew;
  }

  it('P9: a build over 50 MB is zipped to disk and streamed in pieces, peak RSS bounded', async () => {
    const grew = await measureBigBuild();
    expect(grew.rss, 'the engine held the build in memory (RSS)').toBeLessThan(BIG_BOUND);
    expect(grew.buffers, 'the engine held the build in memory (ArrayBuffers)').toBeLessThan(BUFFERS_BOUND);
  }, 300_000);

  it('P9 mutant (negative control): the whole zip buffered goes over the bound', async () => {
    transferSeams.bufferWholeZip = () => true;
    const grew = await measureBigBuild();
    expect(grew.rss, 'the whole-zip path must go over the RSS bound').toBeGreaterThan(BIG_BOUND);
    expect(grew.buffers, 'and over the ArrayBuffers bound').toBeGreaterThan(BUFFERS_BOUND);
  }, 300_000);

  it('P10: a site over 512 MiB is refused before anything is packed or sent', async () => {
    const out = join(dir, 'huge-site');
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'index.html'), '<p>huge</p>');
    const huge = await open(join(out, 'huge.bin'), 'w');
    await huge.truncate(BUILD_MAX_ZIP_BYTES + MIB); // sparse: nothing is written, the size alone is over
    await huge.close();
    Object.assign(transferSeams, { build: () => Promise.resolve({ outDir: out }) });
    const transfersBefore = tx.transfers.size;
    const id = tx.openPublish(installId, site.id, 'Huge');
    const reply = await ask({
      op: 'builds.publish',
      publishId: id,
      projectId: site.id,
      title: 'Huge',
      maxBytes: BUILD_MAX_ZIP_BYTES,
      pieceBytes: MIB,
    });
    expect(reply.ok).toBe(true);
    await settled(id);
    expect(await publishStatus(server.built.services, id)).toMatchObject({ state: 'failed', code: 'too-large' });
    expect(tx.transfers.size, 'no transfer was opened').toBe(transfersBefore);
    await until('the hub is told', () => tx.failedBuilds.has(id), 5_000);
    expect(tx.failedBuilds.get(id)).toMatchObject({ code: 'too-large' });
    await rm(out, { recursive: true, force: true });
  }, 60_000);

  it('P11: the hub’s storage-limit refusal is named in the progress the dialog reads', async () => {
    scriptedBuild();
    tx.refuseNextBuild = {
      status: 413,
      code: 'business-storage-limit',
      details: {
        requestedBytes: String(30 * MIB),
        usedBytes: String(90 * MIB),
        quotaBytes: String(100 * MIB),
        availableBytes: String(10 * MIB),
      },
    };
    const id = await publishAsk(site.id, 'Full');
    await settled(id);
    expect(await publishStatus(server.built.services, id)).toMatchObject({
      state: 'failed',
      code: 'business-storage-limit',
    });
    const progress = await local<{ publish: { state: string; code: string | null; message: string | null } }>(
      'GET',
      `/v1/app-link/projects/${site.id}/publish`,
    );
    expect(progress.json.publish).toMatchObject({ state: 'failed', code: 'business-storage-limit' });
    expect(progress.json.publish.message).toMatch(/storage limit/);
    expect(progress.json.publish.message).toContain('30.0 MiB');
    expect(progress.json.publish.message).toContain('10.0 MiB');
  });

  async function checkCreateKick(): Promise<void> {
    const made = (
      await local<CodeProject>('POST', '/v1/code/projects', {
        name: `Kick ${randomUUID().slice(0, 6)}`,
        source: { kind: 'empty' },
      })
    ).json;
    await until('the hub holds the new project', () => (hub.projects ?? []).some((p) => p.id === made.id), 2_500);
  }

  it('P12: a project made on this computer reaches the hub’s project set at once', async () => {
    await checkCreateKick();
  });

  it('P12 mutant: no kick on create is caught', async () => {
    appLinkSeams.kickOnCreate = () => false;
    await caught(checkCreateKick);
  });

  // ── §P13: a project landing from a hub import is sent in the project set when the import finishes ──

  async function checkImportKick(): Promise<void> {
    const { done } = await runImport(`Kicked ${randomUUID().slice(0, 6)}`);
    expect(done.ok, done.reason).toBe(true);
    await until(
      'the hub holds the imported project in the set',
      () => (hub.projects ?? []).some((p) => p.id === done.appProjectId),
      2_500,
    );
  }

  it('P13: a project landing from a hub import reaches the hub’s project set when the import finishes', async () => {
    await checkImportKick();
  });

  it('P13 mutant: no kick when an import lands is caught', async () => {
    transferSeams.kickOnImport = () => false;
    await caught(checkImportKick);
  });

  // ── §P14: "build with network" for a build that needs `npm install` (opt-in per publish, registries only) ──

  const installs: { dir: string; egress: readonly { host: string; port: number }[] }[] = [];
  /** A scripted install (no real registry offline): it records where it was allowed to connect and writes the dependency. */
  const scriptedInstall = () => {
    installs.length = 0;
    Object.assign(transferSeams, {
      install: async ({
        dir: projectFolder,
        network,
      }: {
        dir: string;
        network: { egress: readonly { host: string; port: number }[] };
      }) => {
        installs.push({ dir: projectFolder, egress: network.egress });
        await mkdir(join(projectFolder, 'node_modules', 'later-dep'), { recursive: true });
        await writeFile(
          join(projectFolder, 'node_modules', 'later-dep', 'package.json'),
          JSON.stringify({ name: 'later-dep', version: '1.0.0', main: 'index.js' }),
        );
        await writeFile(
          join(projectFolder, 'node_modules', 'later-dep', 'index.js'),
          "module.exports = 'installed-later';",
        );
      },
    });
  };
  const needsDep = () =>
    made(`Needs dep ${randomUUID().slice(0, 6)}`, {
      'package.json': JSON.stringify({
        name: 'needs-dep',
        dependencies: { 'later-dep': '1.0.0' },
        scripts: { build: 'node build.js' },
      }),
      'build.js': buildScript("require('later-dep')"),
    });
  const publishNow = (projectId: string, network: boolean) =>
    local<{ buildId?: string; error?: { message: string } }>('POST', `/v1/app-link/projects/${projectId}/publish`, {
      title: 'Needs dep',
      ...(network ? { network: true } : {}),
    });

  async function checkNetworkBuild(): Promise<void> {
    const choice = await sandboxChoice('on');
    expect(choice.kind, 'this rig must be able to make a bubblewrap namespace (run it on the Linux build host)').toBe(
      'sandboxed',
    );
    scriptedInstall();
    // Without the opt-in nothing is installed and the build is refused for its missing dependency (the offline control).
    const plain = await needsDep();
    const refused = await publishNow(plain.id, false);
    expect(refused.status, JSON.stringify(refused.json)).toBe(409);
    expect(installs, 'a publish that was not opted in installed dependencies').toEqual([]);
    // Opted in for this publish: the install runs once, reaching the npm registries alone; the build then lands.
    const before = tx.builds.length;
    const opted = await publishNow(plain.id, true);
    expect(opted.status, JSON.stringify(opted.json)).toBe(200);
    expect(installs.length).toBe(1);
    expect(installs[0]?.egress).toEqual([
      { host: 'registry.npmjs.org', port: 443 },
      { host: 'registry.yarnpkg.com', port: 443 },
    ]);
    expect(tx.builds.length).toBe(before + 1);
    const index = tx.builds.at(-1)?.files.get('index.html')?.toString('utf8') ?? '';
    expect(index).toContain('installed-later');
    // The build after the install has no network again.
    expect(index).toContain('<p>isolated</p>');
    // It is per publish: the next one, not opted in, installs nothing more (the folder keeps what it has).
    const again = await publishNow(plain.id, false);
    expect(again.status).toBe(200);
    expect(installs.length).toBe(1);
  }

  it('P14: a build that needs npm install installs only when this publish opted into the network', async () => {
    await checkNetworkBuild();
  }, 120_000);

  it('P14 mutant: an install without the opt-in is caught', async () => {
    transferSeams.networkOptIn = () => true;
    await caught(checkNetworkBuild);
  }, 120_000);

  it('P14: the install reaches only the registries the project’s and the organization’s blocks leave', async () => {
    const services = server.built.services;
    const project = { id: bare.id, place: { id: bare.id, scope: 'org', orgId: LOCAL_ORG_ID, ownerId: null } } as const;
    const settings = (networkBlock: readonly string[]) => ({ network: 'off', networkAllow: [], networkBlock }) as never;
    await expect(installEgress(services, { ...project, settings: settings([]) })).resolves.toEqual([
      { host: 'registry.npmjs.org', port: 443 },
      { host: 'registry.yarnpkg.com', port: 443 },
    ]);
    await expect(installEgress(services, { ...project, settings: settings(['registry.npmjs.org']) })).resolves.toEqual([
      { host: 'registry.yarnpkg.com', port: 443 },
    ]);
    await expect(
      installEgress(services, { ...project, settings: settings(['npmjs.org', 'yarnpkg.com']) }),
    ).rejects.toMatchObject({ code: 'network-refused' });
  });

  // ── §P15: the picker reads a folder past the listing's limit, page by page, in the host's own order ──

  it('P15: a tree page from `skip` on is exactly the rest of the host’s listing, and stays inside the project', async () => {
    const project = await made('Paged tree', {
      'b.txt': 'b',
      'a.txt': 'a',
      '.hidden': 'h',
      'z/inner.txt': 'i',
      'docs/y.md': 'y',
      'docs/x.md': 'x',
      'Upper.txt': 'u',
    });
    await symlink('/etc/hostname', join(await folderOf(project), 'out-link'));
    await symlink('a.txt', join(await folderOf(project), 'in-link'));
    interface Listing {
      entries: { path: string; kind: string; outsideRoot: boolean; size: number }[];
      truncated: boolean;
      next?: number;
    }
    const tree = (query: string) => local<Listing>('GET', `/v1/code/projects/${project.id}/tree${query}`);
    const full = await tree('');
    expect(full.status).toBe(200);
    expect(full.json.truncated).toBe(false);
    expect(full.json.entries.map((e) => e.path)).toEqual([
      'docs',
      'z',
      '.hidden',
      'Upper.txt',
      'a.txt',
      'b.txt',
      'in-link',
      'out-link',
    ]);
    for (let skip = 1; skip < full.json.entries.length; skip += 1) {
      const page = await tree(`?skip=${String(skip)}`);
      expect(page.json.entries, `skip ${String(skip)}`).toEqual(full.json.entries.slice(skip));
      expect(page.json.truncated).toBe(false);
    }
    expect(full.json.entries.find((e) => e.path === 'out-link')?.outsideRoot).toBe(true);
    expect(full.json.entries.find((e) => e.path === 'in-link')?.outsideRoot).toBe(false);
    // A sub-folder pages the same way, with its own paths.
    const docs = await tree('?path=docs');
    expect((await tree('?path=docs&skip=1')).json.entries).toEqual(docs.json.entries.slice(1));
    // Past the end is an empty last page; a path that leaves the project is refused (a page never reads outside it).
    expect((await tree('?skip=99')).json.entries).toEqual([]);
    expect((await tree('?path=..&skip=1')).status).toBe(400);
    expect((await tree('?path=out-link&skip=1')).status).toBe(400);
  });

  it('status of the link stays connected through all of it', async () => {
    expect((await status()).state).toBe('connected');
  });
});
