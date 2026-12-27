/**
 * verify-self-upgrade's throwaway deployment of the server: an image of the engine (the real engine and agent
 * runtime sources, ./self-upgrade-server.ts as its entry), one compose project per leg with its state on a bind
 * mount, a worker process on the machine, and readers for what the server left in its state folder. The deploy
 * runner's config comes from verify-self-deploy's fixture (the same target shape: version, page and read checks).
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Turn } from '@cuckcode/agent-runtime';
import { docker, freePort, ROOT, spawnChild, waitFor, type Child, type Site } from './self-deploy-fixture.ts';
import { exec } from '../../../deploy-runner/src/engine.ts';

const WORKER = path.join(ROOT, 'scripts/verify/lib/self-upgrade-worker.ts');
const PACKAGES = ['agent-runtime', 'tool-host', 'memory', 'model-routing'] as const;
const FILES = [
  'server/features/engine/engine.ts',
  'scripts/verify/lib/self-upgrade-server.ts',
  'scripts/verify/lib/self-upgrade-session.ts',
  'scripts/verify/lib/frame-socket.ts',
  'scripts/verify/lib/self-upgrade-plan.ts',
];

/** How the server behaves on SIGTERM and after: the build, the negative control and the two mutants. */
export interface ServerSwitches {
  readonly drain: 'on' | 'off';
  readonly journal: 'file' | 'memory';
  readonly reattach: 'on' | 'off';
}

/** Builds `<repo>:v1` and `<repo>:v2` (the same code; only the version differs, as a real upgrade's tag would). */
export async function buildServerImages(
  scratch: string,
  repo: string,
  baseImage: string,
  label: string,
): Promise<void> {
  const context = path.join(scratch, 'server-image');
  const app = path.join(context, 'app');
  for (const name of PACKAGES) {
    cpSync(path.join(ROOT, 'packages', name), path.join(app, 'packages', name), {
      recursive: true,
      filter: (source) => !source.includes(`${path.sep}node_modules`),
    });
  }
  for (const file of FILES) {
    mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    cpSync(path.join(ROOT, file), path.join(app, file));
  }
  writeFileSync(
    path.join(context, 'Dockerfile'),
    [
      `FROM ${baseImage}`,
      'USER root',
      'ARG VERSION',
      'ENV APP_VERSION=$VERSION',
      'COPY app /app',
      `RUN mkdir -p /app/node_modules/@cuckcode && for p in ${PACKAGES.join(' ')}; do ln -s ../../packages/$p /app/node_modules/@cuckcode/$p; done`,
      'WORKDIR /app',
      'ENTRYPOINT []',
      'CMD ["node", "/app/scripts/verify/lib/self-upgrade-server.ts"]',
      '',
    ].join('\n'),
  );
  for (const version of ['v1', 'v2'])
    await docker(
      [
        'build',
        '--pull=false',
        '-q',
        '--label',
        label,
        '--build-arg',
        `VERSION=${version}`,
        '-t',
        `${repo}:${version}`,
        '.',
      ],
      context,
    );
}

export interface ServerSite extends Site {
  readonly state: string;
  readonly worker: Child;
}

/** One leg's deployment: a worker, then the server on v1 through compose, answering on a loopback port. */
export async function makeServerSite(
  run: { readonly id: string; readonly scratch: string },
  repo: string,
  name: string,
  switches: ServerSwitches,
): Promise<ServerSite> {
  const siteRepo = `${repo}-${name}`;
  const project = `${run.id}-${name}`.slice(0, 60);
  const dir = path.join(run.scratch, name);
  const state = path.join(dir, 'state');
  mkdirSync(state, { recursive: true });
  const [port, workerPort] = [await freePort(), await freePort()];
  const workerChild = spawnChild('worker', [WORKER, String(workerPort), path.join(dir, 'worker-root')]);
  await workerChild.waitLine(/^READY$/, 30_000);
  const composeFile = path.join(dir, 'compose.yml');
  const env = {
    APP_PORT: String(port),
    STATE: '/state',
    WORKER_PORT: String(workerPort),
    WRITE_MS: '1500',
    DRAIN: switches.drain,
    JOURNAL: switches.journal,
    REATTACH: switches.reattach,
  };
  writeFileSync(
    composeFile,
    [
      'services:',
      '  app:',
      `    image: ${siteRepo}:latest`,
      '    network_mode: host',
      `    environment: ${JSON.stringify(env)}`,
      `    volumes: ["${state}:/state"]`,
      `    labels: { cc.verify: "${run.id}" }`,
      '    stop_grace_period: 30s',
      '',
    ].join('\n'),
  );
  for (const version of ['v1', 'v2']) await docker(['tag', `${repo}:${version}`, `${siteRepo}:${version}`]);
  await docker(['tag', `${siteRepo}:v1`, `${siteRepo}:latest`]);
  await docker(['compose', '-p', project, '-f', composeFile, 'up', '-d', '--no-build'], dir);
  const url = `http://127.0.0.1:${String(port)}`;
  await waitFor(async () => (await versionOf(url)) === 'v1', 60_000, `${name}: the server never answered on v1`);
  return { name, repo: siteRepo, project, dir, composeFile, port, url, state, worker: workerChild };
}

export async function removeServerSite(site: ServerSite): Promise<void> {
  await site.worker.kill('SIGKILL');
  await exec('docker', ['compose', '-p', site.project, '-f', site.composeFile, 'down', '-t', '30'], {
    timeoutMs: 120_000,
    cwd: site.dir,
  });
}

export async function versionOf(url: string): Promise<string | null> {
  try {
    const response = await fetch(`${url}/version`, { signal: AbortSignal.timeout(2000) });
    return response.status === 200 ? (((await response.json()) as { version?: string }).version ?? null) : null;
  } catch {
    return null;
  }
}

/** The lines the server wrote to `effects.log`: `<version> <what>`. */
export function effects(site: ServerSite): { readonly version: string; readonly what: string }[] {
  const file = path.join(site.state, 'effects.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => ({ version: line.slice(0, line.indexOf(' ')), what: line.slice(line.indexOf(' ') + 1) }));
}

export function checkpoints(site: ServerSite): string[] {
  const file = path.join(site.state, 'checkpoints.log');
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
}

/** The session's turn as the store (the hub's stand-in) last saved it, or null. */
export function storedTurn(site: ServerSite): Turn | null {
  const file = path.join(site.state, 'sessions.json');
  if (!existsSync(file)) return null;
  try {
    const turns = Object.values((JSON.parse(readFileSync(file, 'utf8')) as { turns: Record<string, Turn> }).turns);
    return turns.at(-1) ?? null;
  } catch {
    return null;
  }
}
