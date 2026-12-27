/**
 * Two stand-in hubs (./stand-in-hub.ts) paired with one real local engine at once (accounts phase 4b): the set-up of
 * verify-app-link-many, shared by the per-link proofs. The engine is LOCAL_MODULES on SQLite, its routes reached through
 * `app.inject`; hub A pairs first (the link 'link', the primary), hub B second (a fresh id). `jobs` runs the job worker
 * (a hub import runs as a job); `listen` serves on a loopback port, with the worker gateway and the LAN page on
 * loopback ports of their own (a hub-linked worker's code names a road). A test that needs hub B offered what only the primary offers sets
 * `appLinkSeams.primaryOnly` before `pairTwoHubs`.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppLinkCapability, AppLinkUpItem } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinks, AppLinkStatus } from '../../../../src/api/contract/index.ts';
import { buildApp, migrationSources, type BuiltApp } from '../../../core/app.ts';
import { loadConfig } from '../../../core/config.ts';
import { createDb, type DbHandle } from '../../../core/db/port.ts';
import { LOCAL_MODULES } from '../../index.ts';
import { appLinkSeams } from '../seams.ts';
import { StandInHub } from './stand-in-hub.ts';

export async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

export type HubReply = Extract<AppLinkUpItem, { type: 'reply' }>;

export interface TwoHubs {
  readonly dir: string;
  readonly built: BuiltApp;
  readonly hubA: StandInHub;
  readonly hubB: StandInHub;
  /** 'link' (the primary). */
  readonly idA: string;
  readonly idB: string;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  call<T>(method: string, url: string, body?: unknown): Promise<{ readonly status: number; readonly json: T }>;
  links(): Promise<readonly AppLinkStatus[]>;
  linkOf(id: string): Promise<AppLinkStatus | undefined>;
  /** One request from a hub over its stream; its reply. */
  ask(hub: StandInHub, request: Readonly<Record<string, unknown>>, timeoutMs?: number): Promise<HubReply>;
  close(): Promise<void>;
}

export async function pairTwoHubs(options: {
  readonly prefix: string;
  readonly offer: readonly AppLinkCapability[];
  readonly apiVersion?: string;
  readonly jobs?: boolean;
  readonly listen?: boolean;
  /** Runs after both hubs listen and before either pairs (a test bolts its routes on). */
  readonly beforePair?: (hubs: { readonly hubA: StandInHub; readonly hubB: StandInHub; readonly dir: string }) => void;
}): Promise<TwoHubs> {
  const dir = await mkdtemp(join(tmpdir(), options.prefix));
  appLinkSeams.reconnectDelayMs = () => 50;
  const apiVersion = options.apiVersion ?? '2.11';
  const hubA = new StandInHub({ heartbeatMs: 120, apiVersion, capabilities: options.offer });
  const hubB = new StandInHub({ heartbeatMs: 120, apiVersion, capabilities: options.offer });
  await hubA.start();
  await hubB.start();
  options.beforePair?.({ hubA, hubB, dir });
  const file = join(dir, 'local.db');
  const handle: DbHandle = createDb({ url: file });
  await handle.migrate(migrationSources(LOCAL_MODULES));
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
    DATABASE_URL: `sqlite:${file}`,
    SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
    MAIL_DRIVER: 'memory',
    JOBS_ENABLED: options.jobs === true ? 'true' : 'false',
    RATE_LIMIT_PER_MINUTE: '0',
    RATE_LIMIT_AUTH_PER_MINUTE: '0',
    STORAGE_LOCAL_DIR: join(dir, 'storage'),
    PROJECTS_ROOT: join(dir, 'projects'),
    LLM_MODELS: 'fake/echo',
    ...(options.listen === true
      ? {
          LAN_BIND: '127.0.0.1',
          LAN_PORT: '0',
          LAN_PREVIEW_PORT: '0',
          LAN_STATE_FILE: join(dir, 'lan.json'),
          WORKER_GATEWAY_BIND: '127.0.0.1',
          WORKER_GATEWAY_PORT: '0',
        }
      : {}),
  });
  const built = buildApp({ config, database: handle, modules: LOCAL_MODULES });
  await built.app.ready();
  if (options.jobs === true) built.worker.start();
  if (options.listen === true) await built.app.listen({ host: '127.0.0.1', port: 0 });

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  const call = async <T>(method: string, url: string, body?: unknown) => {
    const res = await built.app.inject({
      method: method as 'GET',
      url,
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
    return { status: res.statusCode, json: (res.body === '' ? null : res.json()) as T };
  };
  const links = async () => (await call<AppLinks>('GET', '/v1/app-links')).json.links;
  const linkOf = async (id: string) => (await links()).find((link) => link.linkId === id);
  const pair = async (hub: StandInHub) => {
    const paired = await call<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    if (paired.status !== 200) throw new Error(`pairing failed: ${JSON.stringify(paired.json)}`);
    return paired.json.linkId ?? '';
  };
  const idA = await pair(hubA);
  const idB = await pair(hubB);
  await until(
    'both hubs connected',
    async () =>
      (await links()).every((link) => link.state === 'connected') && hubA.openStreams === 1 && hubB.openStreams === 1,
  );
  return {
    dir,
    built,
    hubA,
    hubB,
    idA,
    idB,
    call,
    links,
    linkOf,
    ask: async (hub, request, timeoutMs = 30_000) => (await hub.ask(request as never, timeoutMs)) as HubReply,
    async close() {
      if (options.jobs === true) await built.worker.stop(2_000);
      await built.app.close();
      await handle.close();
      await hubA.stop();
      await hubB.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
