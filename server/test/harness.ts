/**
 * The server tests' toolkit: a SQLite database of the file's own (migrated with the modules' files), the app built on
 * it (`app.inject`, no port), a movable clock, and helpers for the common steps.
 *
 *   const t = await testServer();                                         // in beforeAll; `await t.close()` after
 *   const res = await t.request('GET', '/v1/code/projects');              // as the one person
 *
 * There is ONE person (L.11: the auth and orgs modules are archived, so nobody signs up or in): `t.local` is that
 * person (no token needed). The old hosted database dialect and the archived hosted build's tests (sign-up, other people) live on
 * `archive/server-mode` (L.13).
 */
import { appendFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import { buildApp, type BuiltApp } from '../core/app.ts';
import { loadConfig, type ServerConfig } from '../core/config.ts';
import { migrationSources } from '../core/app.ts';
import { createDb, type DbHandle } from '../core/db/port.ts';
import type { ServerModule } from '../core/module.ts';
import { LOCAL_USER_ID } from '../features/auth/local.ts';
import { LOCAL_MODULES } from '../features/index.ts';

export interface Signed {
  readonly userId: string;
  readonly email: string;
  readonly accessToken: string;
  readonly refreshToken: string;
}

export interface RequestOptions {
  readonly token?: string;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface TestServer {
  readonly built: BuiltApp;
  /** The storage port of this server. */
  readonly handle: DbHandle;
  /** The database file (`sqlite:<file>`), for a test that opens it again. */
  readonly url: string;
  /** The one person (an empty token: the in-process app needs none). */
  readonly local: Signed;
  readonly config: ServerConfig;
  /** Moves the server's clock (tokens, codes and invitations expire by it). */
  advance(ms: number): void;
  /** The server's clock now (after `advance`). */
  now(): Date;
  request(method: string, url: string, options?: RequestOptions): Promise<LightMyRequestResponse>;
  /** Runs the queued background jobs now. */
  runJobs(): Promise<number>;
  close(): Promise<void>;
}

export const PASSWORD = 'correct horse battery';

/** A SQLite database of its own, migrated for `modules` (`close` removes the file). */
async function sqliteDatabase(
  modules: readonly ServerModule[],
): Promise<{ url: string; handle: DbHandle; close(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'server-test-sqlite-'));
  const file = join(dir, 'local.db');
  const handle = createDb({ url: file });
  await handle.migrate(migrationSources(modules));
  return {
    url: `sqlite:${file}`,
    handle,
    async close() {
      await handle.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/**
 * `HUNT_IO_REPORT=<file>`: every server test is a hang hunter (core/http/hang-hunter.test.ts). Each write transaction
 * held across a turn of the event loop, and everything else the database guard reports, is appended to the file as
 * one JSON line naming the test. Off by default (the IO watch costs on every async resource).
 */
function watchEveryHold(handle: DbHandle): void {
  const file = process.env['HUNT_IO_REPORT'];
  if (file === undefined || file === '') return;
  handle.watchIo(true);
  handle.reportGuard((error, kind) => {
    const test = expect.getState().currentTestName ?? '(outside a test)';
    const testFile = expect.getState().testPath ?? '';
    appendFileSync(file, `${JSON.stringify({ kind, test, testFile, message: error.message, stack: error.stack })}\n`);
  });
}

export async function testServer(
  env: Readonly<Record<string, string>> = {},
  modules: readonly ServerModule[] = LOCAL_MODULES,
): Promise<TestServer> {
  const db = await sqliteDatabase(modules);
  const handle = db.handle;
  const storageDir = await mkdtemp(join(tmpdir(), 'server-test-storage-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: db.url,
    SERVER_SECRET: 'test-secret-test-secret-test-secret',
    JOBS_ENABLED: 'false',
    // Tests make many requests from one address: only the rate-limit tests turn this on.
    RATE_LIMIT_PER_MINUTE: '0',
    // Uploads and project folders land in a folder of the file's own (never ./data in the tree); the fake model
    // answers without pauses unless a test wants them.
    STORAGE_LOCAL_DIR: storageDir,
    PROJECTS_ROOT: join(storageDir, 'projects'),
    LLM_MODELS: 'fake/echo,fake/think,fake/fail',
    LLM_FAKE_DELAY_MS: '0',
    // A write transaction held over 2 s fails the test that caused it (core/db/connection-guard.ts).
    STRICT_DB_HOLDS: 'true',
    ...env,
  });
  let offset = 0;
  const built = buildApp({
    config,
    database: handle,
    modules,
    now: () => new Date(Date.now() + offset),
  });
  await built.app.ready();
  watchEveryHold(handle);

  const request: TestServer['request'] = async (method, url, options = {}) =>
    built.app.inject({
      method: method as 'GET',
      url,
      headers: {
        ...(options.token === undefined || options.token === '' ? {} : { authorization: `Bearer ${options.token}` }),
        // Raw bytes (an upload's chunk) go as octet-stream.
        ...(options.body instanceof Uint8Array ? { 'content-type': 'application/octet-stream' } : {}),
        ...options.headers,
      },
      ...(options.body === undefined
        ? {}
        : {
            payload:
              options.body instanceof Uint8Array
                ? Buffer.from(options.body)
                : (options.body as Record<string, unknown>),
          }),
    });

  const local: Signed = { userId: LOCAL_USER_ID, email: 'you@localhost', accessToken: '', refreshToken: '' };

  const server: TestServer = {
    built,
    handle,
    url: db.url,
    local,
    config,
    advance(ms) {
      offset += ms;
    },
    now: () => new Date(Date.now() + offset),
    request,
    runJobs: () => built.worker.drain(),
    async close() {
      await built.app.close();
      await db.close();
      await rm(storageDir, { recursive: true, force: true });
    },
  };
  return server;
}
