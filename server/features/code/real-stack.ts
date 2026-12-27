/**
 * The code module's whole stack on this machine, for its proofs (./check-backend.ts, ./walk-server.ts, verify-hooks,
 * verify-borrow, the runs, tool and workflow verifies): a SQLite database of its own, the local engine on loopback
 * with a launch token, a runner on this machine's Docker socket with the coding image (`cc-sandbox-node:24`,
 * ./sandbox/Dockerfile) whose sandboxes count against the hub host, and a sample project of the one person. There is
 * no account to sign in to (L.11–L.13): a request carries `Authorization: Bearer <token>`, and a proof that calls the
 * services directly acts as `principal()`, the one person. `stop()` removes the sandboxes it made, the server, the
 * database and the folders.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { detectCapabilities } from '../../../runner/src/capabilities.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { Dialback } from '../../../runner/src/dialback.ts';
import { socketEngine } from '../../../runner/src/engine.ts';
import { resolveRoot } from '../../../runner/src/paths.ts';
import { Runner } from '../../../runner/src/runner.ts';
import { socketNetworks } from '../../../runner/src/egress/networks.ts';
import { RunNetworkManager } from '../../../runner/src/run-network/manager.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sandboxesOf } from '../sandboxes/module.ts';

const RUNNER_ID = 'code-stack-1';

export interface CodeStackOptions {
  readonly port?: number;
  /** Browser origins allowed to call it (a dev server's). */
  readonly corsOrigins?: readonly string[];
  /** Default 'code' (the runner's one profile); anything else is a negative control. */
  readonly profile?: string;
  readonly socket?: string;
  readonly image?: string;
}

export interface CodeStack {
  readonly server: RunningServer;
  readonly url: string;
  /** The launch token every request carries (`Authorization: Bearer <token>`). */
  readonly token: string;
  /** The one person, as a handler sees them: for a proof that calls the services directly. */
  principal(): Promise<Principal>;
  /** The one person's sample project (`tiny-math`). */
  readonly project: CodeProject;
  stop(): Promise<void>;
}

function digestOf(image: string): string {
  const digests = JSON.parse(
    execFileSync('docker', ['image', 'inspect', image, '--format', '{{json .RepoDigests}}'], { encoding: 'utf8' }),
  ) as string[];
  const digest = digests[0];
  if (digest === undefined)
    throw new Error(`${image} has no digest (docker build -t ${image} server/features/code/sandbox)`);
  return digest;
}

export async function startCodeStack(options: CodeStackOptions): Promise<CodeStack> {
  const socket = options.socket ?? '/var/run/docker.sock';
  const digest = digestOf(options.image ?? 'cc-sandbox-node:24');
  const secret = randomBytes(24).toString('hex');
  const databaseDir = mkdtempSync(join(tmpdir(), 'code-stack-db-'));
  const databaseUrl = `sqlite:${join(databaseDir, 'cuck.db')}`;
  const projects = mkdtempSync(join(tmpdir(), 'code-stack-projects-'));
  const storage = mkdtempSync(join(tmpdir(), 'code-stack-storage-'));
  const cleanups: (() => Promise<void> | void)[] = [
    () => {
      rmSync(storage, { recursive: true, force: true });
    },
    () => {
      rmSync(projects, { recursive: true, force: true });
    },
    () => {
      rmSync(databaseDir, { recursive: true, force: true });
    },
  ];
  const stop = async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  };
  const token = randomBytes(32).toString('hex');
  try {
    const config = loadConfig({
      ...process.env,
      NODE_ENV: 'development',
      DATABASE_URL: databaseUrl,
      HOST: '127.0.0.1',
      LOCAL_TOKEN: token,
      PORT: String(options.port ?? 0),
      LOG_LEVEL: process.env['LOG_LEVEL'] ?? 'warn',
      RATE_LIMIT_PER_MINUTE: '0',
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_DIR: storage,
      PROJECTS_ROOT: projects,
      RUNNER_SECRETS: JSON.stringify({ [RUNNER_ID]: secret }),
      FLEET_HUB_RUNNER_ID: RUNNER_ID,
      CODE_SANDBOX_PROFILE: options.profile ?? 'code',
      LLM_MODELS: 'fake/echo,fake/think,fake/fail',
      ...(options.corsOrigins === undefined ? {} : { CORS_ORIGINS: options.corsOrigins.join(',') }),
    });
    const server = await startServer(config, LOCAL_MODULES);
    cleanups.push(() => server.stop());
    const engine = socketEngine(socket);
    const runnerConfig = parseConfig({
      runnerId: RUNNER_ID,
      hubUrl: `${server.url.replace(/^http/, 'ws')}/v1/runner/link`,
      socketPath: socket,
      projectRoot: projects,
      sandboxUid: process.getuid?.() ?? 1000,
      sandboxGid: process.getgid?.() ?? 1000,
      images: { node: digest },
      profiles: { code: { image: 'node', memoryMiB: 512, cpus: 1, pids: 256, tmpMiB: 64 } },
    });
    const link: { dialback: Dialback | null } = { dialback: null };
    // Run networks (A4.2): the peer relays run on the sandbox image (it has node); their sockets in a short folder.
    const runSockets = mkdtempSync(join(tmpdir(), 'ccrun-'));
    cleanups.push(() => {
      rmSync(runSockets, { recursive: true, force: true });
    });
    const runNetwork = new RunNetworkManager({
      runnerId: RUNNER_ID,
      engine,
      networks: socketNetworks(socket),
      socketDir: runSockets,
      relayImageRef: digest,
      uid: runnerConfig.sandboxUid,
      gid: runnerConfig.sandboxGid,
    });
    const runner = new Runner(runnerConfig, {
      engine,
      capabilities: detectCapabilities(await engine.info(), await engine.version()),
      realRoot: await resolveRoot(projects),
      emit: (event) => link.dialback?.push(event),
      emitStream: (frame) => link.dialback?.pushStream(frame),
      runNetwork,
    });
    const dialback = new Dialback({
      url: runnerConfig.hubUrl,
      runnerId: RUNNER_ID,
      secret,
      runner,
      log: () => undefined,
    });
    link.dialback = dialback;
    runner.start();
    dialback.connect();
    cleanups.push(async () => {
      dialback.close();
      runner.stopTimers();
      for (const sandbox of await runner.list()) await runner.remove(sandbox.sandboxId).catch(() => undefined);
    });
    for (let waited = 0; sandboxesOf(server.built.services)?.isConnected(RUNNER_ID) !== true; waited += 100) {
      if (waited > 10_000) throw new Error('the runner did not connect');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    // The stack's one person (L.11: no accounts): any request with the launch token is them.
    const created = await fetch(`${server.url}/v1/code/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'tiny-math', source: { kind: 'sample' } }),
    });
    if (created.status !== 200)
      throw new Error(`the sample project: ${String(created.status)} ${await created.text()}`);
    const services = server.built.services;
    return {
      server,
      url: server.url,
      token,
      principal: () => localPrincipal(services.db, services.now()),
      project: (await created.json()) as CodeProject,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
