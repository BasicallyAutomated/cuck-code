/**
 * verify-incidents' deploy target: the real deploy runner (deploy-runner/src/service.ts: its journal, executor, HMAC
 * API and alert outbox) over a pretend machine. The engine moves tags between in-memory image ids and "brings the
 * project up" by serving whatever `:latest` points at; a real HTTP server answers the runner's health gate for the
 * version being served (a `broken` version fails its page and its read). No Docker, no real site.
 */
import { createServer, type Server } from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Sender } from '../../../../deploy-runner/src/alerts/outbox.ts';
import { parseConfig } from '../../../../deploy-runner/src/config.ts';
import type { DeployEngine } from '../../../../deploy-runner/src/engine.ts';
import { startRunner, type RunningRunner } from '../../../../deploy-runner/src/service.ts';

export const REPO = 'registry.test/app';

export interface FakeTarget {
  readonly runner: RunningRunner;
  readonly apiUrl: string;
  readonly hubSecret: string;
  readonly alertToken: string;
  readonly secretFile: string;
  readonly tokenFile: string;
  /** The version the pretend site answers right now. */
  serving(): string | null;
  load(version: string, broken?: boolean): void;
  close(): Promise<void>;
}

const listen = (server: Server): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });

/** Starts the pretend site on `initial` and a runner whose only target is it (`projectId` its coding project). */
export async function startFakeTarget(options: {
  readonly projectId: string;
  readonly initial: string;
  /** Where the runner's own alert channel delivers (the server's alert route, through `inject`). */
  readonly deliver: Sender;
}): Promise<FakeTarget> {
  const images = new Map<string, string>();
  const broken = new Set<string>();
  let serving: string | null = null;
  const versionOf = (id: string | undefined): string | null => {
    for (const [ref, value] of images)
      if (value === id && !ref.endsWith(':latest') && !ref.endsWith(':rollback')) return ref.split(':')[1] ?? null;
    return null;
  };
  const load = (version: string, isBroken = false): void => {
    images.set(`${REPO}:${version}`, `sha256:${version.padEnd(12, '0')}`);
    if (isBroken) broken.add(version);
  };
  const engine: DeployEngine = {
    imageId: (ref) => Promise.resolve(images.get(ref) ?? null),
    tag: (source, destination) => {
      const id = source.startsWith('sha256:') ? source : images.get(source);
      if (id === undefined) return Promise.reject(new Error(`no image ${source}`));
      images.set(destination, id);
      return Promise.resolve();
    },
    composeUp: () => {
      serving = versionOf(images.get(`${REPO}:latest`));
      return Promise.resolve();
    },
    run: async (command, vars) => {
      if (command.name === 'snapshot') await writeFile(vars['snapshotPath'] ?? '', 'pg_dump stand-in\n');
      return { code: 0, output: 'ok\n' };
    },
  };
  load(options.initial);
  images.set(`${REPO}:latest`, images.get(`${REPO}:${options.initial}`) ?? '');
  serving = options.initial;
  const site = createServer((request, response) => {
    const healthy = serving !== null && !broken.has(serving);
    if (request.url === '/version') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ version: serving }));
    } else if (request.url === '/login') {
      response.writeHead(healthy ? 200 : 502);
      response.end(healthy ? '<form id="sign-in">' : 'bad gateway');
    } else {
      response.writeHead(healthy ? 200 : 500);
      response.end(healthy ? '{"items":[]}' : '{}');
    }
  });
  const sitePort = await listen(site);
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-incidents-runner-'));
  const hubSecret = 'incidents-verify-hub-secret-0123456789';
  const alertToken = 'incidents-verify-alert-token-0123456789';
  const secretFile = path.join(dir, 'hub.secret');
  const tokenFile = path.join(dir, 'alert.token');
  const headerFile = path.join(dir, 'alert.header');
  await writeFile(secretFile, hubSecret, { mode: 0o600 });
  await writeFile(tokenFile, alertToken, { mode: 0o600 });
  await writeFile(headerFile, `Bearer ${alertToken}`, { mode: 0o600 });
  const base = `http://127.0.0.1:${String(sitePort)}`;
  const config = parseConfig({
    runnerId: 'incidents-verify',
    journalPath: path.join(dir, 'journal.db'),
    shipLogDir: path.join(dir, 'ship'),
    listen: { host: '127.0.0.1', port: 0 },
    clients: { hub: { secretFile, role: 'hub' } },
    alerts: [
      {
        kind: 'http',
        url: 'http://server.test/v1/deploys/incidents/alerts',
        authHeader: { name: 'Authorization', valueFile: headerFile },
      },
    ],
    targets: [
      {
        id: 'app',
        name: 'Test app',
        projectId: options.projectId,
        images: [REPO],
        compose: { project: 'incidents-verify', files: ['/nonexistent/compose.yml'], cwd: dir },
        snapshot: { name: 'snapshot', argv: ['dump', '{snapshotPath}'], timeoutMs: 1000 },
        snapshotDir: path.join(dir, 'snapshots'),
        health: {
          timeoutMs: 1500,
          intervalMs: 100,
          checks: [
            { kind: 'version', url: `${base}/version`, field: 'version' },
            { kind: 'page', url: `${base}/login`, contains: 'sign-in' },
            { kind: 'read', url: `${base}/api/items`, contains: 'items' },
          ],
        },
        rollbackHealthTimeoutMs: 1500,
        confirmAfterMs: 600_000,
      },
    ],
  });
  const runner = await startRunner(config, () => undefined, { engine, sender: options.deliver });
  const apiPort = (runner.api.address() as AddressInfo).port;
  return {
    runner,
    apiUrl: `http://127.0.0.1:${String(apiPort)}`,
    hubSecret,
    alertToken,
    secretFile,
    tokenFile,
    serving: () => serving,
    load,
    async close() {
      await runner.stop();
      await new Promise((resolve) => site.close(resolve));
    },
  };
}
