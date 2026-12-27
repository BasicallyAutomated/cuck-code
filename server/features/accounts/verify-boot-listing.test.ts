/**
 * verify-boot-listing (2026-12-03: after the update started at 14:53, /v1/models/catalogue held only the shipped
 * Fireworks and Anthropic entries until someone saved an AI account; HY4 Flash was not selectable). The AI accounts'
 * keys listed fine from a side process and on every account save: only the listing the engine starts with never landed.
 * The cause: that listing began inside the accounts module's start-up step, and the modules after it held the event
 * loop for ~18 s (the live log: app-link `connecting` → `connected` and every other I/O waited until `Server listening`,
 * at each launch), past the listing's 10 s per-source limit; the timed-out run still counted as the last listing, so
 * nothing asked again for LLM_CATALOGUE_REFRESH_HOURS.
 *
 * Through the real boot path (`startServer` with LOCAL_MODULES, a SQLite file of its own), with a stand-in Fireworks on
 * a loopback port (never a real, billed call) and one more module whose start-up holds the loop past that limit, as the
 * live engine's did: an engine that boots with a Fireworks key saved as an AI account at an earlier launch, and none in
 * its environment, lists that key's models in /v1/models/catalogue with no account saved in this launch.
 */
import { setLiveCatalogue } from '@cuckcode/model-routing';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, ModelCatalogue, ModelListing } from '../../../src/api/contract/index.ts';
import { loadConfig } from '../../core/config.ts';
import { defineModule } from '../../core/module.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { LOCAL_MODULES } from '../index.ts';

const KEY = `fw_${'b'.repeat(40)}`;
const NEW_MODEL = 'accounts/fireworks/models/hy4-flash';
const NEW_ID = `fireworks/${NEW_MODEL}`;
/** A second key, saved while the engine runs, lists a model of its own. */
const KEY_2 = `fw_${'c'.repeat(40)}`;
const MODEL_2 = 'accounts/fireworks/models/glm-6-air';
const TOKEN = randomBytes(32).toString('hex');
/** Past the listing's 10 s per-source limit (core/llm/live-catalogue.ts `LISTING_TIMEOUT_MS`); the live start-up held ~18 s. */
const BUSY_MS = 10_500;

/** Resolved once the busy start-up below has begun. */
let busyBegan = (): void => undefined;
let busy = Promise.resolve();

/**
 * The live engine's start-up as the listing met it: a module after the accounts whose start-up step keeps the event
 * loop busy past the listing's per-source limit (synchronous work, as its SQLite sweeps and route set-up are).
 */
const busyStart = defineModule({
  id: 'busy-start',
  afterMigrate: () => {
    busyBegan();
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, BUSY_MS);
    return Promise.resolve();
  },
});

describe('verify-boot-listing', () => {
  let vendor: Server;
  let dir: string;
  let server: RunningServer | null = null;
  /** The model-list requests the stand-in answered. */
  let listings = 0;

  beforeAll(async () => {
    vendor = createServer((request, response) => {
      if (request.url?.startsWith('/inference/v1/models') !== true) {
        response.writeHead(404).end();
        return;
      }
      listings += 1;
      const id = request.headers.authorization === `Bearer ${KEY_2}` ? MODEL_2 : NEW_MODEL;
      const data = [{ id, kind: 'HF_BASE_MODEL', supports_chat: true, context_length: 524_288 }];
      // As Fireworks across the internet answers (DNS, TLS, the round trip), not within the instant a loopback port
      // would: not before the busy start-up has begun.
      void busy.then(() => {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data }));
      });
    });
    await new Promise<void>((resolve) => vendor.listen(0, '127.0.0.1', resolve));
    dir = mkdtempSync(join(tmpdir(), 'boot-listing-'));
  });
  afterAll(async () => {
    await server?.stop();
    setLiveCatalogue(null);
    await new Promise<void>((resolve) => {
      vendor.close(() => {
        resolve();
      });
    });
    rmSync(dir, { recursive: true, force: true });
  });

  /** One launch of the engine on the same folder: no vendor key in its environment, the stand-in as Fireworks. */
  const boot = (modules = LOCAL_MODULES) =>
    startServer(
      loadConfig({
        // Not 'test': a test engine asks no vendor unless handed a fetch, and this is the real start-up.
        NODE_ENV: 'development',
        LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
        HOST: '127.0.0.1',
        PORT: '0',
        LOCAL_TOKEN: TOKEN,
        DATABASE_URL: `sqlite:${join(dir, 'local.db')}`,
        SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
        MAIL_DRIVER: 'memory',
        JOBS_ENABLED: 'false',
        RATE_LIMIT_PER_MINUTE: '0',
        RATE_LIMIT_AUTH_PER_MINUTE: '0',
        STORAGE_LOCAL_DIR: join(dir, 'storage'),
        PROJECTS_ROOT: join(dir, 'projects'),
        LLM_MODELS: 'fake/echo',
        // This machine's own engine holds the default LAN and worker-gateway ports: none of them here.
        LAN_BIND: '127.0.0.1',
        LAN_PORT: '0',
        LAN_PREVIEW_PORT: '0',
        LAN_STATE_FILE: join(dir, 'lan.json'),
        WORKER_GATEWAY_BIND: '192.0.2.1',
        WORKER_GATEWAY_PORT: '0',
        FIREWORKS_BASE_URL: `http://127.0.0.1:${String((vendor.address() as AddressInfo).port)}/inference/v1`,
      }),
      modules,
    );

  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    if (server === null) throw new Error('no engine');
    const response = await fetch(`${server.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return JSON.parse(text) as T;
  };

  it('lists a saved Fireworks account’s models at start, with no account saved in this launch', async () => {
    // An earlier launch: the person saves their Fireworks key as an AI account.
    server = await boot();
    expect(server.built.services.config.FIREWORKS_API_KEY).toBeUndefined();
    await call<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'HomeLab Fireworks API',
      vendor: 'fireworks',
      scope: 'organization',
      secret: KEY,
    });
    await server.built.services.models.refresh?.();
    await server.stop();
    server = null;
    // What that launch listed is gone with its process.
    setLiveCatalogue(null);
    listings = 0;
    busy = new Promise((resolve) => {
      busyBegan = resolve;
    });

    // This launch: nobody saves an account, and the start-up is as busy as the live one; the catalogue lists the key's
    // models.
    server = await boot([...LOCAL_MODULES, busyStart]);
    const { models } = await call<ModelCatalogue>('GET', '/v1/models/catalogue');
    expect(listings, 'the start-up asked the stand-in for its models').toBeGreaterThan(0);
    expect(
      models.find((model) => model.id === NEW_ID),
      'the model the saved key lists',
    ).toMatchObject({
      listed: true,
      contextTokens: 524_288,
    });
    // Two launches and a start-up held past the listing's limit: longer than the in-process default.
  }, 120_000);

  it('an account saved while the engine runs lists its models once the save has committed', async () => {
    await call<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'A second Fireworks key',
      vendor: 'fireworks',
      scope: 'organization',
      secret: KEY_2,
    });
    await server?.built.services.models.refresh?.();
    const { models } = await call<ModelCatalogue>('GET', '/v1/models/catalogue');
    expect(models.find((model) => model.id === `fireworks/${MODEL_2}`)).toMatchObject({ listed: true });
    expect(models.find((model) => model.id === NEW_ID)).toMatchObject({ listed: true });

    // Where a person sees it (Settings › My AI accounts): each key by its label, its count, no error; Refresh models
    // asks again and answers when it has.
    const listing = await call<ModelListing>('GET', '/v1/models/listing');
    expect(listing.accountsError).toBeNull();
    expect(listing.sources.map(({ vendor, label, models: count, error }) => ({ vendor, label, count, error }))).toEqual(
      [
        { vendor: 'fireworks', label: 'HomeLab Fireworks API', count: 1, error: null },
        { vendor: 'fireworks', label: 'A second Fireworks key', count: 1, error: null },
      ],
    );
    expect(JSON.stringify(listing)).not.toContain(KEY);
    const before = listings;
    const refreshed = await call<ModelListing>('POST', '/v1/models/listing/refresh');
    expect(listings).toBe(before + 2);
    expect(refreshed.sources.every((source) => source.at !== null && source.error === null)).toBe(true);
  }, 60_000);
});
