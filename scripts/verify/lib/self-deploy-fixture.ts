/**
 * verify-self-deploy's throwaway deployment: tiny test images (a few lines of Node over a base image already on the
 * machine, never pulled), one compose project per check on a loopback port, the runner's and the watchdog's config
 * files, and helpers to start, kill, stop and continue their processes. Every image and container carries the run's
 * name and is removed at the end; nothing else on the machine is touched.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { exec } from '../../../deploy-runner/src/engine.ts';
import { base32Encode } from '../../../deploy-runner/status/totp.ts';

export const ROOT = path.resolve(import.meta.dirname, '../../..');
const CHILD = path.join(ROOT, 'scripts/verify/lib/self-deploy-child.ts');

const SERVER = `
import { createServer } from 'node:http';
const version = process.env.APP_VERSION ?? '?';
const broken = process.env.APP_BROKEN === '1';
setTimeout(() => {
  createServer((req, res) => {
    if (req.url === '/version') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ version })); return; }
    if (req.url === '/login') { res.writeHead(broken ? 502 : 200); res.end(broken ? 'bad gateway' : '<form id="sign-in"></form>'); return; }
    if (req.url === '/api/items') { res.writeHead(broken ? 500 : 200); res.end(broken ? '{}' : '{"items":[]}'); return; }
    res.writeHead(404); res.end();
  }).listen(8000, '0.0.0.0');
}, 500);
`;

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

export async function docker(args: readonly string[], cwd?: string): Promise<string> {
  const result = await exec('docker', args, { timeoutMs: 180_000, ...(cwd === undefined ? {} : { cwd }) });
  if (result.code !== 0) throw new Error(`docker ${args.slice(0, 3).join(' ')}: ${result.output.trim().slice(-600)}`);
  return result.output.trim();
}

export const imageId = async (ref: string): Promise<string | null> => {
  const result = await exec('docker', ['image', 'inspect', '--format', '{{.Id}}', ref], { timeoutMs: 30_000 });
  return result.code === 0 ? result.output.trim() : null;
};

/** The versions every check can deploy: good ones and one whose page and read fail. */
export const VERSIONS = { v1: false, v2: false, v4: false, v3broken: true } as const;
export type Version = keyof typeof VERSIONS;

export interface Run {
  readonly id: string;
  readonly scratch: string;
  readonly baseRepo: string;
}

export async function buildImages(run: Run, baseImage: string): Promise<void> {
  const dir = path.join(run.scratch, 'image');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'server.mjs'), SERVER);
  writeFileSync(
    path.join(dir, 'Dockerfile'),
    `FROM ${baseImage}\nARG VERSION\nARG BROKEN=0\nENV APP_VERSION=$VERSION APP_BROKEN=$BROKEN\nCOPY server.mjs /srv/server.mjs\nENTRYPOINT []\nCMD ["node", "/srv/server.mjs"]\n`,
  );
  for (const [version, broken] of Object.entries(VERSIONS)) {
    await docker(
      [
        'build',
        '--pull=false',
        '-q',
        '--label',
        `cc.verify=${run.id}`,
        '--build-arg',
        `VERSION=${version}`,
        '--build-arg',
        `BROKEN=${broken ? '1' : '0'}`,
        '-t',
        `${run.baseRepo}:${version}`,
        '.',
      ],
      dir,
    );
  }
}

/** One check's own deployment: its image repository, compose project and port. */
export interface Site {
  readonly name: string;
  readonly repo: string;
  readonly project: string;
  readonly dir: string;
  readonly composeFile: string;
  readonly port: number;
  readonly url: string;
}

export async function makeSite(run: Run, name: string): Promise<Site> {
  const repo = `${run.baseRepo}-${name}`;
  const project = `${run.id}-${name}`.slice(0, 60);
  const dir = path.join(run.scratch, name);
  mkdirSync(dir, { recursive: true });
  const port = await freePort();
  const composeFile = path.join(dir, 'compose.yml');
  writeFileSync(
    composeFile,
    `services:\n  app:\n    image: ${repo}:latest\n    ports: ["127.0.0.1:${String(port)}:8000"]\n    labels: { cc.verify: "${run.id}" }\n    stop_grace_period: 1s\n    cpus: 1\n    mem_limit: 256m\n    memswap_limit: 256m\n`,
  );
  for (const version of Object.keys(VERSIONS))
    await docker(['tag', `${run.baseRepo}:${version}`, `${repo}:${version}`]);
  await docker(['tag', `${repo}:v1`, `${repo}:latest`]);
  await docker(['compose', '-p', project, '-f', composeFile, 'up', '-d', '--no-build'], dir);
  const site = { name, repo, project, dir, composeFile, port, url: `http://127.0.0.1:${String(port)}` };
  await waitFor(async () => (await served(site)) === 'v1', 30_000, `${name}: v1 never came up`);
  return site;
}

export async function removeSite(site: Site): Promise<void> {
  await exec('docker', ['compose', '-p', site.project, '-f', site.composeFile, 'down', '-t', '1', '--remove-orphans'], {
    timeoutMs: 120_000,
    cwd: site.dir,
  });
}

export async function removeImages(run: Run): Promise<void> {
  const refs = await exec(
    'docker',
    ['images', '--filter', `reference=${run.baseRepo}*`, '--format', '{{.Repository}}:{{.Tag}}'],
    { timeoutMs: 60_000 },
  );
  const list = refs.output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.endsWith(':<none>'));
  if (list.length > 0) await exec('docker', ['rmi', '-f', ...list], { timeoutMs: 120_000 });
  await exec('docker', ['image', 'prune', '-f', '--filter', `label=cc.verify=${run.id}`], { timeoutMs: 120_000 });
}

/** The version the site answers right now, or null. */
export async function served(site: Site): Promise<string | null> {
  try {
    const response = await fetch(`${site.url}/version`, { signal: AbortSignal.timeout(2000) });
    if (response.status !== 200) return null;
    return ((await response.json()) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}

export async function waitFor(test: () => Promise<boolean> | boolean, ms: number, what: string): Promise<void> {
  const until = Date.now() + ms;
  for (;;) {
    if (await test()) return;
    if (Date.now() >= until) throw new Error(`timed out (${String(Math.round(ms / 1000))} s): ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Polls `get` until `done` holds or `ms` passes; answers the last value either way. */
export async function poll<T>(
  get: () => Promise<T>,
  done: (value: T) => boolean,
  ms: number,
): Promise<{ value: T; met: boolean }> {
  const until = Date.now() + ms;
  for (;;) {
    const value = await get();
    if (done(value)) return { value, met: true };
    if (Date.now() >= until) return { value, met: false };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

export function secretFile(dir: string, name: string, value: string): string {
  const file = path.join(dir, name);
  writeFileSync(file, value, { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}

export interface RunnerFiles {
  readonly configPath: string;
  readonly apiUrl: string;
  readonly statusUrl: string;
  readonly hubSecret: string;
  readonly watchdogSecret: string;
  readonly totpSecret: Buffer;
  readonly journalPath: string;
  readonly snapshotDir: string;
}

/** While this file exists, the test target's snapshot command fails (the not-reversible leg's refusal case). */
export const snapshotFailsMarker = (site: Site): string => path.join(site.dir, 'snapshot-fails');

export function targetJson(site: Site, settleSeconds: number, snapshotDir: string): Record<string, unknown> {
  return {
    id: 'app',
    name: `Test app ${site.name}`,
    images: [site.repo],
    compose: { project: site.project, files: [site.composeFile], cwd: site.dir },
    preGates: [
      {
        name: 'image-loaded',
        argv: ['docker', 'image', 'inspect', '--format', '{{.Id}}', `${site.repo}:{version}`],
        timeoutMs: 30_000,
      },
    ],
    postRestart: [{ name: 'settle', argv: ['sleep', String(settleSeconds)], timeoutMs: (settleSeconds + 30) * 1000 }],
    snapshot: {
      name: 'snapshot',
      // Writes the file it is named, unless the leg has put the "fails" marker down (a database that is unreachable).
      argv: [
        'sh',
        '-c',
        'if [ -e "$1" ]; then echo "snapshot refused: the database is unreachable" >&2; exit 3; fi; echo "pg_dump stand-in $(date)" > "$0"',
        '{snapshotPath}',
        snapshotFailsMarker(site),
      ],
      timeoutMs: 30_000,
    },
    snapshotDir,
    health: {
      timeoutMs: 8000,
      intervalMs: 500,
      checks: [
        { kind: 'version', url: `${site.url}/version`, field: 'version' },
        { kind: 'page', url: `${site.url}/login`, contains: 'sign-in' },
        { kind: 'read', url: `${site.url}/api/items`, contains: 'items' },
      ],
    },
    rollbackHealthTimeoutMs: 30_000,
    confirmAfterMs: 600_000,
  };
}

export async function writeRunnerConfig(
  site: Site,
  options: {
    readonly settleSeconds: number;
    readonly watchdogQuietMs?: number;
    readonly alerts?: readonly Record<string, unknown>[];
    readonly audit?: { readonly url: string };
    /** Changes the target's configuration (the self-update legs: a restore, a code, a lock, pinned checks). */
    readonly target?: (target: Record<string, unknown>, dir: string) => Record<string, unknown>;
  },
): Promise<RunnerFiles> {
  const dir = path.join(site.dir, 'runner');
  mkdirSync(dir, { recursive: true });
  const snapshotDir = path.join(dir, 'snapshots');
  const hubSecret = base32Encode(crypto.getRandomValues(new Uint8Array(24)));
  const watchdogSecret = base32Encode(crypto.getRandomValues(new Uint8Array(24)));
  const totpSecret = Buffer.from(crypto.getRandomValues(new Uint8Array(20)));
  const apiPort = await freePort();
  const statusPort = await freePort();
  const journalPath = path.join(dir, 'journal.db');
  const config = {
    runnerId: `runner-${site.name}`.slice(0, 40),
    journalPath,
    shipLogDir: path.join(dir, 'ship'),
    listen: { host: '127.0.0.1', port: apiPort },
    clients: {
      hub: { secretFile: secretFile(dir, 'hub.secret', hubSecret), role: 'hub' },
      watchdog: { secretFile: secretFile(dir, 'watchdog.secret', watchdogSecret), role: 'watchdog' },
    },
    ...(options.watchdogQuietMs === undefined ? {} : { watchdog: { quietMs: options.watchdogQuietMs } }),
    ...(options.audit === undefined ? {} : { audit: { url: options.audit.url, clientId: 'hub' } }),
    status: {
      host: '127.0.0.1',
      port: statusPort,
      users: [{ name: 'owner', totpSecretFile: secretFile(dir, 'owner.totp', base32Encode(totpSecret)) }],
    },
    alerts: options.alerts ?? [],
    targets: [
      options.target === undefined
        ? targetJson(site, options.settleSeconds, snapshotDir)
        : options.target(targetJson(site, options.settleSeconds, snapshotDir), dir),
    ],
  };
  const configPath = path.join(dir, 'runner.json');
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  return {
    configPath,
    apiUrl: `http://127.0.0.1:${String(apiPort)}`,
    statusUrl: `http://127.0.0.1:${String(statusPort)}`,
    hubSecret,
    watchdogSecret,
    totpSecret,
    journalPath,
    snapshotDir,
  };
}

export function writeWatchdogConfig(
  site: Site,
  runner: RunnerFiles,
  alerts: readonly Record<string, unknown>[],
): string {
  const dir = path.join(site.dir, 'watchdog');
  mkdirSync(dir, { recursive: true });
  const config = {
    watchdogId: `watchdog-${site.name}`.slice(0, 40),
    journalPath: path.join(dir, 'watchdog.db'),
    runner: {
      url: runner.apiUrl,
      clientId: 'watchdog',
      secretFile: secretFile(dir, 'runner.secret', runner.watchdogSecret),
    },
    pollMs: 1000,
    quietMs: 6000,
    alerts,
    targets: [
      {
        id: 'app',
        name: `Test app ${site.name}`,
        deadlineMs: 120_000,
        health: [
          { kind: 'page', url: `${site.url}/login`, contains: 'sign-in' },
          { kind: 'read', url: `${site.url}/api/items`, contains: 'items' },
        ],
        rollback: {
          name: 'rollback',
          argv: [
            'sh',
            '-c',
            `docker tag ${site.repo}:rollback ${site.repo}:latest && docker compose -p ${site.project} -f ${site.composeFile} up -d --no-build`,
          ],
          timeoutMs: 120_000,
        },
      },
    ],
  };
  const file = path.join(dir, 'watchdog.json');
  writeFileSync(file, JSON.stringify(config, null, 2));
  return file;
}

/** A child process with its output kept, readable line by line. */
export interface Child {
  readonly process: ChildProcess;
  readonly output: string[];
  waitLine(pattern: RegExp, ms: number): Promise<RegExpExecArray>;
  kill(signal?: NodeJS.Signals): Promise<void>;
}

export function startChild(role: string, file: string, mutant = 'none'): Child {
  return spawnChild(role, [CHILD, role, file, mutant]);
}

/** Any Node script as a child (verify-self-upgrade's worker): `node <argv…>` from the checkout's root. */
export function spawnChild(role: string, argv: readonly string[]): Child {
  const child = spawn(process.execPath, [...argv], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  const output: string[] = [];
  let partial = '';
  const onData = (chunk: Buffer): void => {
    partial += chunk.toString('utf8');
    const lines = partial.split('\n');
    partial = lines.pop() ?? '';
    output.push(...lines);
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  return {
    process: child,
    output,
    async waitLine(pattern, ms) {
      const until = Date.now() + ms;
      for (;;) {
        for (const line of output) {
          const found = pattern.exec(line);
          if (found !== null) return found;
        }
        if (child.exitCode !== null)
          throw new Error(`${role} exited ${String(child.exitCode)}: ${output.slice(-15).join('\n')}`);
        if (Date.now() >= until)
          throw new Error(`${role}: no line ${String(pattern)}; last output:\n${output.slice(-15).join('\n')}`);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    },
    async kill(signal = 'SIGKILL') {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise<void>((resolve) =>
        child.once('exit', () => {
          resolve();
        }),
      );
      child.kill(signal);
      if (signal === 'SIGKILL' || signal === 'SIGTERM')
        await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
    },
  };
}
