/**
 * verify-local-self's deploy target (D.7): the REAL deploy runner (deploy-runner/src/service.ts: journal, executor,
 * HMAC API) whose one target is "this app", over a pretend machine. Nothing is built or deployed anywhere:
 *
 *  - the `build` pre-gate makes the version's image (an in-memory id), after the test lets it (`build.release()`), or
 *    fails when the test says so: the build that runs for minutes on the real host, during which sessions go on;
 *  - `composeUp` is the restart: it awaits the test's `onRestart` (which stops the app's process with SIGTERM and
 *    starts the next one over the same app folder), then serves whatever `:latest` points at;
 *  - a real HTTP server answers the health gate for the version served, and only once the test opens it
 *    (`gate.open()`), so the test can look at the new process while its sessions are held; a `broken` version never
 *    passes.
 */
import { createServer, type Server } from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { parseConfig } from '../../../../deploy-runner/src/config.ts';
import type { DeployEngine } from '../../../../deploy-runner/src/engine.ts';
import { startRunner, type RunningRunner } from '../../../../deploy-runner/src/service.ts';

export const SELF_REPO = 'cuckcode-serve-proof';
export const SELF_TARGET = 'cuckcode';

export interface Hold {
  release(): void;
  fail(): void;
  readonly started: Promise<void>;
}

export interface FakeSelfTarget {
  readonly runner: RunningRunner;
  readonly apiUrl: string;
  readonly hubSecret: string;
  readonly secretFile: string;
  serving(): string | null;
  /** The next build waits here. */
  build(): Hold;
  /** The health gate answers only once open (and never for a broken version). */
  readonly gate: { open(): void; close(): void };
  breakVersion(version: string): void;
  onRestart(hook: (serving: string | null) => Promise<void>): void;
  close(): Promise<void>;
}

const listen = (server: Server): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });

interface Build extends Hold {
  readonly done: Promise<boolean>;
  markStarted(): void;
}

function hold(): Build {
  let started: () => void = () => undefined;
  let finish: (ok: boolean) => void = () => undefined;
  const startedP = new Promise<void>((resolve) => {
    started = resolve;
  });
  const done = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  return {
    started: startedP,
    done,
    markStarted: () => {
      started();
    },
    release: () => {
      finish(true);
    },
    fail: () => {
      finish(false);
    },
  };
}

export async function startFakeSelfTarget(initial: string): Promise<FakeSelfTarget> {
  const images = new Map<string, string>();
  const broken = new Set<string>();
  let serving: string | null = initial;
  let open = false;
  let nextBuild: Build | null = null;
  let restart: (serving: string | null) => Promise<void> = () => Promise.resolve();
  const versionOf = (id: string | undefined): string | null => {
    for (const [ref, value] of images)
      if (value === id && !ref.endsWith(':latest') && !ref.endsWith(':rollback')) return ref.split(':')[1] ?? null;
    return null;
  };
  const load = (version: string): void => {
    images.set(`${SELF_REPO}:${version}`, `sha256:${version.padEnd(16, '0')}`);
  };
  const engine: DeployEngine = {
    imageId: (ref) => Promise.resolve(images.get(ref) ?? null),
    tag: (source, destination) => {
      const id = source.startsWith('sha256:') ? source : images.get(source);
      if (id === undefined) return Promise.reject(new Error(`no image ${source}`));
      images.set(destination, id);
      return Promise.resolve();
    },
    composeUp: async () => {
      serving = versionOf(images.get(`${SELF_REPO}:latest`));
      await restart(serving);
    },
    run: async (command, vars) => {
      if (command.name === 'build') {
        const build = nextBuild;
        nextBuild = null;
        build?.markStarted();
        const ok = build === null ? true : await build.done;
        if (!ok) return { code: 1, output: 'the build failed\n' };
        load(vars['version'] ?? '');
        return { code: 0, output: 'built\n' };
      }
      if (command.name === 'snapshot') await writeFile(vars['snapshotPath'] ?? '', 'data copy stand-in\n');
      return { code: 0, output: 'ok\n' };
    },
  };
  load(initial);
  images.set(`${SELF_REPO}:latest`, images.get(`${SELF_REPO}:${initial}`) ?? '');
  const site = createServer((request, response) => {
    const healthy = open && serving !== null && !broken.has(serving);
    if (request.url === '/__lan/build') {
      response.writeHead(healthy ? 200 : 503, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ build: serving }));
    } else if (request.url === '/__lan/login') {
      response.writeHead(healthy ? 200 : 502);
      response.end(healthy ? '<form id="sign-in">' : 'bad gateway');
    } else {
      response.writeHead(healthy ? 200 : 503);
      response.end(JSON.stringify({ ready: healthy }));
    }
  });
  const sitePort = await listen(site);
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-self-runner-'));
  const hubSecret = 'self-verify-hub-secret-0123456789abcdef';
  const secretFile = path.join(dir, 'app.secret');
  await writeFile(secretFile, hubSecret, { mode: 0o600 });
  const base = `http://127.0.0.1:${String(sitePort)}`;
  const config = parseConfig({
    runnerId: 'self-verify',
    journalPath: path.join(dir, 'journal.db'),
    shipLogDir: path.join(dir, 'ship'),
    listen: { host: '127.0.0.1', port: 0 },
    clients: { app: { secretFile, role: 'hub' } },
    targets: [
      {
        id: SELF_TARGET,
        name: 'This Cuck Code',
        projectId: null,
        images: [SELF_REPO],
        compose: { project: 'self-verify', files: ['/nonexistent/compose.yml'], cwd: dir },
        preGates: [{ name: 'build', argv: ['build', '{version}', '{jobId}'], timeoutMs: 120_000 }],
        snapshot: { name: 'snapshot', argv: ['copy', '{snapshotPath}'], timeoutMs: 1000 },
        snapshotDir: path.join(dir, 'snapshots'),
        health: {
          timeoutMs: 60_000,
          intervalMs: 100,
          checks: [
            { kind: 'version', url: `${base}/__lan/build`, field: 'build' },
            { kind: 'page', url: `${base}/__lan/login`, contains: 'sign-in' },
            { kind: 'read', url: `${base}/__lan/ready`, contains: '"ready":true' },
          ],
        },
        rollbackHealthTimeoutMs: 60_000,
        confirmAfterMs: 600_000,
      },
    ],
  });
  const runner = await startRunner(config, () => undefined, { engine, sender: () => Promise.resolve() });
  const apiPort = (runner.api.address() as AddressInfo).port;
  return {
    runner,
    apiUrl: `http://127.0.0.1:${String(apiPort)}`,
    hubSecret,
    secretFile,
    serving: () => serving,
    build() {
      const next = hold();
      nextBuild = next;
      return next;
    },
    gate: {
      open: () => {
        open = true;
      },
      close: () => {
        open = false;
      },
    },
    breakVersion: (version) => broken.add(version),
    onRestart(hook) {
      restart = hook;
    },
    async close() {
      await runner.stop();
      await new Promise((resolve) => site.close(resolve));
    },
  };
}
