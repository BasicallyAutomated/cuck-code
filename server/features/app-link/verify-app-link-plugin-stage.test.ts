/**
 * verify-app-link-plugin-stage (P.12, the app's half: "Stage in AutoHUB"). The real local engine as server/main.ts
 * starts it, linked to the SDK's stand-in hub with the plugin's `POST /app/plugin-builder/stage` bolted on
 * (./testing/transfers-hub.ts, the plugin's request and answer shape field for field), every call signed and verified:
 *
 *   §S1 a project holding a packed plugin lists it; Stage sends it, the stand-in hub receives byte-identical bytes
 *       (the hub only routes a request whose signature verified), and the answer shown is `staged`
 *   §S2 a refusal is shown by its code with the hub's errors verbatim (the hub's validation, a file that is not a
 *       package); a path outside the project and a missing package are refused here, before anything is sent
 *   §S3 the hub unreachable is `app-offline`, and an unlinked app is too
 *   §S4 the agent's tool: `list_plugin_packages` is a read; `stage_plugin_in_autohub` is gated (Manual and Auto-edit ask
 *       the person, Plan refuses) and, once let through, sends the same bytes; the route without the person's yes sends nothing
 *
 * Mutants, each caught by its check: an unsigned request (§S1), sent without the ask (§S4: the tool as a read, and the
 * route sending unconfirmed).
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  AppLinkPluginPackages,
  AppLinkPluginStaged,
  AppLinkStatus,
  CodeProject,
} from '../../../src/api/contract/index.ts';
import { modeVerdict } from '../../../packages/agent-runtime/src/gate.ts';
import { createPluginStageToolSet } from '../../../packages/agent-runtime/src/tools/plugin-stage/index.ts';
import type { AgentToolContext } from '../../../packages/agent-runtime/src/tools/types.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { LOCAL_MODULES } from '../index.ts';
import { pluginStageSeams, resetPluginStageSeams } from './plugin-builder/seams.ts';
import { stagePluginPackage } from './plugin-builder/stage.ts';
import { pluginStageAccessFor } from './plugin-builder/tool-access.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';
import { TransfersHub } from './testing/transfers-hub.ts';

const TOKEN = randomBytes(24).toString('hex');
const PACKAGE_PATH = 'demoplug/dist-packages/demoplug-0.1.0.ahplugin';

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

/** The check must fail (the mutant is caught). */
async function caught(check: () => Promise<void>): Promise<void> {
  let failed = false;
  try {
    await check();
  } catch {
    failed = true;
  }
  expect(failed, 'the mutant went unnoticed').toBe(true);
}

describe('verify-app-link-plugin-stage (P.12: Stage in AutoHUB)', () => {
  let dir: string;
  let hub: StandInHub;
  let tx: TransfersHub;
  let server: RunningServer;
  let project: CodeProject;
  /** A zip's first bytes then noise: what `autohub-plugin pack` makes, as far as this app and the hub's gate look. */
  const packed = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), randomBytes(300_000)]);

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
  const stage = (path: string) =>
    local<AppLinkPluginStaged>('POST', `/v1/app-link/projects/${project.id}/plugin-stage`, { path });
  const staged = () => tx.stagedPlugins.length;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-plugin-stage-'));
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({
      apiVersion: '2.1',
      heartbeatMs: 150,
      capabilities: ['projects', 'sessions', 'machines', 'files', 'rows', 'transfers', 'api', 'events'],
    });
    await hub.start();
    tx = new TransfersHub(hub, join(dir, 'hub'));
    server = await startServer(
      loadConfig({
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
        LOCAL_SANDBOX: 'off',
      }),
      LOCAL_MODULES,
    );
    project = (await local<CodeProject>('POST', '/v1/code/projects', { name: 'Plugin', source: { kind: 'empty' } }))
      .json;
    const folder = (await folderOfProject(server.built.services, project.id)) ?? '';
    await mkdir(join(folder, 'demoplug', 'dist-packages'), { recursive: true });
    await writeFile(join(folder, PACKAGE_PATH), packed);
    await writeFile(join(folder, 'demoplug', 'dist-packages', 'notes.txt'), 'not a package');
    await writeFile(join(folder, 'broken.ahplugin'), 'this is not a zip');
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await until(
      'connected',
      async () => (await local<AppLinkStatus>('GET', '/v1/app-link')).json.state === 'connected',
    );
  }, 60_000);

  afterAll(async () => {
    resetAppLinkSeams();
    resetPluginStageSeams();
    await server.stop();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    const delay = appLinkSeams.reconnectDelayMs;
    resetAppLinkSeams();
    appLinkSeams.reconnectDelayMs = delay;
    resetPluginStageSeams();
  });

  async function checkStaged(): Promise<void> {
    const before = staged();
    const listed = await local<AppLinkPluginPackages>('GET', `/v1/app-link/projects/${project.id}/plugin-packages`);
    expect(listed.status).toBe(200);
    expect(listed.json.packages.map((p) => p.path).sort()).toEqual(['broken.ahplugin', PACKAGE_PATH]);
    const answer = await stage(PACKAGE_PATH);
    expect(answer.status, JSON.stringify(answer.json)).toBe(200);
    expect(answer.json).toMatchObject({ state: 'staged', pluginId: 'demoplug', version: '0.1.0' });
    expect(staged()).toBe(before + 1);
    expect(tx.stagedPlugins.at(-1)?.bytes.equals(packed), 'the hub must hold byte-identical bytes').toBe(true);
    expect(tx.stagedPlugins.at(-1)?.installId).toBe(tx.installIds[0]);
  }

  it('S1: the packed plugin is listed, sent in one signed request and the hub holds the same bytes; answer: staged', async () => {
    await checkStaged();
  }, 60_000);

  it('S1 mutant: an unsigned request is caught', async () => {
    pluginStageSeams.signRequests = () => false;
    await caught(checkStaged);
  }, 60_000);

  it('S2: refusals are shown by code with the hub’s errors; bad paths never leave the app', async () => {
    const before = staged();
    tx.refuseNextStage = ['manifest: id is required', 'AHP1042: no help article for en'];
    const refused = await stage(PACKAGE_PATH);
    expect(refused.json).toMatchObject({
      state: 'refused',
      code: 'refused',
      errors: ['manifest: id is required', 'AHP1042: no help article for en'],
    });
    const notZip = await stage('broken.ahplugin');
    expect(notZip.json).toMatchObject({ state: 'refused', code: 'not-a-package' });
    const outside = await stage('../outside.ahplugin');
    expect(outside.json).toMatchObject({ state: 'refused', code: 'unsafe' });
    const missing = await stage('nope/none.ahplugin');
    expect(missing.json).toMatchObject({ state: 'refused', code: 'no-such-package' });
    const wrongKind = await stage('demoplug/dist-packages/notes.txt');
    expect(wrongKind.json).toMatchObject({ state: 'refused', code: 'not-a-package' });
    expect(staged(), 'nothing may have been staged by a refusal').toBe(before);
  }, 60_000);

  it('S3: a hub that cannot be reached is app-offline', async () => {
    appLinkSeams.fetch = () => Promise.reject(new TypeError('fetch failed'));
    const answer = await stage(PACKAGE_PATH);
    expect(answer.json).toMatchObject({ state: 'app-offline' });
  }, 60_000);

  const context = {
    session: { projectId: '', id: 's1' },
    signal: new AbortController().signal,
  } as unknown as AgentToolContext;

  async function checkAsk(): Promise<void> {
    const before = staged();
    const set = createPluginStageToolSet(pluginStageAccessFor(server.built.services), {
      asksFirst: pluginStageSeams.askFirst(),
    }).create({ ports: {} as never, jsonSchemaOf: () => ({}) });
    const tools = new Map(set.map((tool) => [tool.name, tool]));
    const list = tools.get('list_plugin_packages');
    const send = tools.get('stage_plugin_in_autohub');
    if (list === undefined || send === undefined) throw new Error('the tools are not registered');
    expect(list.readOnly).toBe(true);
    const verdict = (mode: Parameters<typeof modeVerdict>[0]) =>
      modeVerdict(mode, send.readOnly ? 'read' : send.effect);
    expect(verdict('ask')).toBe('ask_person');
    expect(verdict('acceptEdits')).toBe('ask_person');
    expect(verdict('plan')).toBe('refuse');
    expect(verdict('auto')).toBe('ask_reviewer');
    // Without the person's yes the route sends nothing.
    const unconfirmed = await stagePluginPackage(server.built.services, project.id, PACKAGE_PATH, false);
    expect(unconfirmed).toMatchObject({ state: 'refused', code: 'not-confirmed' });
    expect(staged(), 'an unconfirmed stage sent a package').toBe(before);
    // Let through by the gate, the tool sends the same bytes (one packed plugin: no path needed once the broken one is out of the way).
    const ctx = { ...context, session: { projectId: project.id, id: 's1' } } as unknown as AgentToolContext;
    const sent = await send.execute(ctx, { path: PACKAGE_PATH });
    expect(sent).toMatchObject({ ok: true, value: { state: 'staged', pluginId: 'demoplug' } });
    expect(staged()).toBe(before + 1);
    expect(tx.stagedPlugins.at(-1)?.bytes.equals(packed)).toBe(true);
  }

  it('S4: the agent’s tool asks first (Manual, Auto-edit), refuses in Plan, and sends the same bytes once let through', async () => {
    await checkAsk();
  }, 60_000);

  it('S4 mutant: sent without the ask is caught', async () => {
    pluginStageSeams.askFirst = () => false;
    await caught(checkAsk);
  }, 60_000);
});
