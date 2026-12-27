/**
 * verify-local-runs (L.8, strip step 3): multi-machine runs, SSH targets and the sandbox egress log in LOCAL mode, on
 * the real local engine (SQLite, the app secret from the vault, `LOCAL_MODULES`) in a process of its
 * own, with the real `cuck worker` code (device key, handshake, journal-backed WorkerSide, the Node host) and the real
 * runner (its link, its egress proxy) dialling it from this one.
 *
 *  - server/main.ts itself: two workers pair by code and connect; set to Direct, a `lan` run puts one step on each
 *    (a lease per role, each role's artifact read back, the run passed and torn down: no lease left open). The same
 *    run is REFUSED, before anything starts, when a role takes or names this app's own port, or (on the worker that is
 *    this machine) works in or names this app's own storage (./own-guard.ts).
 *  - the egress log (./testing/local-engine.ts: main.ts's start plus the one step no local route takes yet): a
 *    project's command runs in its sandbox on the linked runner (the runner's exec over the host-exec engine: the
 *    gate's rigs carry no container engine) and asks for a host the project does not allow; the runner's egress proxy
 *    refuses it, and the line reaches the project's egress log over the runner link.
 *  - NEGATIVE CONTROL: the engine with runs, ssh-targets and sandbox-egress left out of LOCAL_MODULES
 *    (../realtime/testing/engine-without.ts): the run cannot start and the project has no egress log. (SSH targets'
 *    routes answer not found in local mode until project secrets do, L.7: ../ssh-targets/ssh-targets-local.test.ts
 *    proves the module there.)
 *  - MUTANT: the same engine with ./testing/lan-block-skipped.ts loaded (local mode skips the own-ports-and-storage
 *    check): the run on this app's own port goes through, so the refusal check above catches it.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type {
  CodeProject,
  CodeProjectEgress,
  MachineEntry,
  MachinePairingCode,
  MachinesData,
  Run,
  RunArtifactContent,
  RunRoleSpec,
  StartRunRequest,
} from '../../../src/api/contract/index.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { detectCapabilities } from '../../../runner/src/capabilities.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { Dialback } from '../../../runner/src/dialback.ts';
import { EgressManager } from '../../../runner/src/egress/manager.ts';
import type { NetworkEngine } from '../../../runner/src/egress/networks.ts';
import { EgressProxy } from '../../../runner/src/egress/proxy.ts';
import { SOCKET_NAME } from '../../../runner/src/egress/relay.ts';
import { resolveRoot } from '../../../runner/src/paths.ts';
import { Runner } from '../../../runner/src/runner.ts';
import { HostExecEngine } from '../../../runner/src/worker-mode/host-engine.ts';
import { hostFingerprint } from '../machines/pairing.ts';
import { workerReport } from '../machines/fixture.ts';

const SERVER_ROOT = path.join(import.meta.dirname, '..', '..');
const MAIN = path.join(SERVER_ROOT, 'main.ts');
const ENGINE = path.join(import.meta.dirname, 'testing', 'local-engine.ts');
const WITHOUT = path.join(import.meta.dirname, '..', 'realtime', 'testing', 'engine-without.ts');
const MUTANT = pathToFileURL(path.join(import.meta.dirname, 'testing', 'lan-block-skipped.ts')).href;
const LEFT_OUT = 'runs,ssh-targets,sandbox-egress';
const RUNNER_ID = 'local-egress-runner';
const RUNNER_SECRET = 'r'.repeat(40);
const ACTIVE = new Set<Run['state']>(['starting', 'running', 'collecting']);

interface Engine {
  readonly base: string;
  readonly port: number;
  readonly dir: string;
  readonly token: string;
  send(command: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>>;
  stop(): Promise<void>;
}

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup().catch(() => undefined);
});

/** Asks `condition` every quarter second until it holds: HTTP polls stay well under the engine's rate limit. */
async function until(condition: () => boolean | Promise<boolean>, what: string, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function scratch(prefix: string): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), prefix)));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** The environment the desktop app gives the engine (engine.rs), with the file vault and a launch token. */
function launcherEnv(dir: string, token: string, extra: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'],
    HOME: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: token,
    DATABASE_URL: `sqlite:${path.join(dir, 'cuck.db')}`,
    PROJECTS_ROOT: path.join(dir, 'projects'),
    STORAGE_LOCAL_DIR: path.join(dir, 'storage'),
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'silent',
    LAN_PORT: '0',
    LAN_PREVIEW_PORT: '0',
    LOCAL_VAULT_STORE: 'file',
    ...extra,
  };
}

/** Starts `script` (main.ts, the test engine or engine-without) as its own Node process; waits for its ready line. */
async function startEngine(
  script: string,
  options: {
    readonly args?: readonly string[];
    readonly scriptArgs?: readonly string[];
    readonly env?: Record<string, string>;
  } = {},
): Promise<Engine> {
  const dir = await scratch('cc-local-runs-app-');
  const token = randomBytes(32).toString('hex');
  const child: ChildProcess = spawn(
    process.execPath,
    [...(options.args ?? []), script, ...(options.scriptArgs ?? [])],
    {
      env: launcherEnv(dir, token, options.env ?? {}),
      cwd: SERVER_ROOT,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let err = '';
  child.stderr?.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
  const waiting = new Map<number, (value: Record<string, unknown>) => void>();
  let ready: ((port: number) => void) | undefined;
  createInterface({ input: child.stdout ?? process.stdin }).on('line', (line) => {
    const match = /^engine-ready port=(\d+)\s*$/.exec(line);
    if (match !== null) {
      ready?.(Number(match[1]));
      return;
    }
    if (!line.startsWith('{')) return;
    const value = JSON.parse(line) as Record<string, unknown>;
    const id = value['id'];
    if (typeof id === 'number') waiting.get(id)?.(value);
  });
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`no engine-ready line within 60 s: ${err.slice(-2000)}`));
    }, 60_000);
    ready = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`the engine exited (${String(code)}) before it was ready: ${err.slice(-2000)}`));
    });
  });
  let next = 0;
  const exited = new Promise<void>((resolve) =>
    child.once('exit', () => {
      resolve();
    }),
  );
  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    await exited;
    clearTimeout(timer);
  };
  cleanups.push(stop);
  return {
    base: `http://127.0.0.1:${String(port)}`,
    port,
    dir,
    token,
    send: (command) =>
      new Promise((resolve) => {
        next += 1;
        waiting.set(next, resolve);
        child.stdin?.write(`${JSON.stringify({ id: next, ...command })}\n`);
      }),
    stop,
  };
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
async function api<T>(
  engine: Engine,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const response = await fetch(`${engine.base}${url}`, {
    method,
    headers: {
      authorization: `Bearer ${engine.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as T };
}

interface Worker {
  readonly machineId: string;
  readonly folder: string;
}

/** Pairs a real worker with a code from the app's panel API, connects it and sets it to Direct. */
async function pairWorker(app: Engine, fingerprint: string): Promise<Worker> {
  const root = await scratch('cc-local-runs-worker-');
  const folder = path.join(root, 'work');
  await mkdir(folder, { recursive: true });
  const made = await api<MachinePairingCode>(app, 'POST', '/v1/machines/pairing-codes', {});
  expect(made.status).toBe(200);
  const identity = await newIdentity(app.base);
  const report = workerReport(fingerprint);
  const paired = await dial({ url: connectUrl(app.base), identity, report, pairingCode: made.body.code });
  paired.socket.close();
  const live: Identity = {
    stored: { ...identity.stored, machineId: paired.machineId },
    sign: (payload) => identity.sign(payload),
  };
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: hostFactory([root], false, process.env),
  });
  cleanups.push(() => side.close());
  const { socket } = await dial({ url: connectUrl(app.base), identity: live, report });
  side.attach(socket);
  const online = async () => {
    const listed = await api<MachinesData>(app, 'GET', '/v1/machines');
    return listed.body.machines.find((machine) => machine.id === paired.machineId)?.online === true;
  };
  await until(online, 'the worker to connect', 15_000);
  const direct = await api<MachineEntry>(app, 'PATCH', `/v1/machines/${paired.machineId}`, { ceiling: 'direct' });
  expect(direct.status, JSON.stringify(direct.body)).toBe(200);
  return { machineId: paired.machineId, folder };
}

async function newProject(app: Engine, name: string, settings?: Record<string, unknown>): Promise<CodeProject> {
  const made = await api<CodeProject>(app, 'POST', '/v1/code/projects', {
    name,
    source: { kind: 'empty' },
    ...(settings === undefined ? {} : { settings }),
  });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  return made.body;
}

const step = (name: string, worker: Worker, overrides: Partial<RunRoleSpec> = {}): RunRoleSpec => ({
  name,
  machineId: worker.machineId,
  level: 'direct',
  workdir: worker.folder,
  command: `echo from-${name} > ${name}.txt`,
  order: 0,
  readiness: { kind: 'none' },
  port: null,
  until: 'exit',
  artifacts: [`${name}.txt`],
  ...overrides,
});

const lanRun = (roles: readonly RunRoleSpec[]): StartRunRequest => ({
  name: 'two machines',
  roles,
  timeoutSeconds: 60,
  network: 'lan',
});

/** Reads the run every half second (the topology view polls every 2 s) until it ends. */
async function settled(app: Engine, runId: string): Promise<Run> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const read = await api<Run>(app, 'GET', `/v1/runs/${runId}`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    if (!ACTIVE.has(read.body.state)) return read.body;
    if (Date.now() > deadline) throw new Error(`the run did not end: ${JSON.stringify(read.body.events)}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** The ways a run reaches this app's own ports and storage, each answered: refused (true) or started (false). */
async function ownRefusals(app: Engine, project: CodeProject, remote: Worker, here: Worker) {
  const start = async (role: RunRoleSpec) => {
    const answer = await api<{ error?: { code: string; message: string } }>(
      app,
      'POST',
      `/v1/projects/${project.id}/runs`,
      lanRun([role]),
    );
    return {
      refused: answer.status === 400 && answer.body.error?.code === 'validation',
      message: answer.body.error?.message ?? '',
    };
  };
  const db = path.join(app.dir, 'cuck.db');
  return {
    // Any machine: this app's port, taken or named.
    takesPort: await start(step('takes', remote, { port: app.port })),
    namesPort: await start(step('names', remote, { command: `curl -s http://127.0.0.1:${String(app.port)}/v1/fleet` })),
    // This machine: a folder holding this app's storage, a command naming it.
    folder: await start(step('folder', here, { workdir: app.dir })),
    namesDb: await start(step('reads', here, { command: `cat ${db} > copy.db` })),
    namesVault: await start(step('vault', here, { command: 'cat ../../app-secret.key' })),
  };
}

describe('verify-local-runs (L.8)', () => {
  it('server/main.ts in local mode: a lan run puts a step on each of two workers; this app’s own ports and storage are refused', async () => {
    const app = await startEngine(MAIN);
    const remote = await pairWorker(app, workerReport().fingerprint);
    // The second worker is THIS machine (its fingerprint is this host's): its storage rule applies.
    const here = await pairWorker(app, hostFingerprint());
    const listed = await api<MachinesData>(app, 'GET', '/v1/machines');
    expect(listed.body.machines.find((machine) => machine.id === here.machineId)?.isHubHost).toBe(true);
    const project = await newProject(app, 'Two machines');

    const started = await api<Run>(
      app,
      'POST',
      `/v1/projects/${project.id}/runs`,
      lanRun([step('a', remote), step('b', here)]),
    );
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body.network).toBe('lan');
    const run = await settled(app, started.body.id);
    expect(run.state, JSON.stringify(run.events)).toBe('passed');
    expect(run.roles.map((role) => [role.name, role.machineId, role.placement, role.state, role.exitCode])).toEqual([
      ['a', remote.machineId, 'worker-direct', 'exited', 0],
      ['b', here.machineId, 'worker-direct', 'exited', 0],
    ]);
    for (const artifact of run.artifacts) {
      const read = await api<RunArtifactContent>(app, 'GET', `/v1/runs/${run.id}/artifacts/${artifact.id}`);
      expect(read.status).toBe(200);
      expect(read.body.content).toBe(`from-${artifact.role}\n`);
    }
    // Torn down: each role's lease ended with the run.
    const after = await api<MachinesData>(app, 'GET', '/v1/machines');
    for (const worker of [remote, here])
      expect(after.body.machines.find((machine) => machine.id === worker.machineId)?.leases).toEqual([]);

    const refusals = await ownRefusals(app, project, remote, here);
    expect(refusals.takesPort).toEqual({ refused: true, message: expect.stringMatching(/this app’s own/) as unknown });
    expect(refusals.namesPort.refused).toBe(true);
    expect(refusals.folder).toEqual({
      refused: true,
      message: expect.stringMatching(/holds this app’s own storage/) as unknown,
    });
    expect(refusals.namesDb).toEqual({ refused: true, message: expect.stringMatching(/cuck\.db/) as unknown });
    expect(refusals.namesVault.refused).toBe(true);
    // Nothing refused ever started.
    const runs = await api<{ runs: Run[] }>(app, 'GET', `/v1/projects/${project.id}/runs`);
    expect(runs.body.runs.map((each) => each.id)).toEqual([run.id]);
    await app.stop();
  }, 180_000);

  it('a project’s sandboxed command on the linked runner: the refused request lands in its egress log', async () => {
    const app = await startEngine(ENGINE, {
      env: { RUNNER_SECRETS: JSON.stringify({ [RUNNER_ID]: RUNNER_SECRET }), FLEET_HUB_RUNNER_ID: RUNNER_ID },
    });
    const project = await newProject(app, 'Egress', { network: 'custom', networkAllow: ['allowed.example'] });

    // The runner: the real Runner, its link and its egress proxy, over the host-exec engine (no container engine).
    const runnerRoot = await scratch('cc-local-runs-runner-');
    const socketDir = await scratch('cce-');
    const place = await app.send({ op: 'place', projectId: project.id });
    expect(place).toMatchObject({ ok: true });
    const scope = String(place['scope']);
    await mkdir(
      scope === 'server'
        ? path.join(runnerRoot, 'server', project.id)
        : path.join(runnerRoot, scope, String(place['ownerId']), project.id),
      { recursive: true },
    );
    const uid = process.getuid?.() ?? 1000;
    const config = parseConfig({
      runnerId: RUNNER_ID,
      hubUrl: `ws://127.0.0.1:${String(app.port)}/v1/runner/link`,
      socketPath: '/nonexistent.sock',
      projectRoot: runnerRoot,
      sandboxUid: uid,
      sandboxGid: uid,
      images: { base: `alpine@sha256:${'4'.repeat(64)}` },
      profiles: { code: { image: 'base', memoryMiB: 256, cpus: 1, pids: 64, tmpMiB: 16 } },
      idleStopSeconds: 60,
      egress: { socketDir, relayImage: 'base' },
    });
    const egressConfig = config.egress;
    if (egressConfig === null) throw new Error('no egress section');
    const networks = new Map<string, Readonly<Record<string, string>>>();
    const memoryNetworks: NetworkEngine = {
      ensureNetwork: (name, labels) => {
        networks.set(name, labels);
        return Promise.resolve(name);
      },
      removeNetwork: (name) => {
        networks.delete(name);
        return Promise.resolve();
      },
      inspectNetwork: (name) => {
        const labels = networks.get(name);
        return Promise.resolve(labels === undefined ? null : { labels });
      },
    };
    const engine = new HostExecEngine();
    let dialback: Dialback | null = null;
    const manager = new EgressManager({
      runnerId: RUNNER_ID,
      engine,
      networks: memoryNetworks,
      proxy: new EgressProxy({
        settings: { denyHosts: egressConfig.denyHosts, routes: egressConfig.routes },
        record: (entry) => {
          dialback?.pushEgress(entry);
        },
        onCanary: () => undefined,
      }),
      socketDir,
      relayImageRef: `alpine@sha256:${'4'.repeat(64)}`,
      uid,
      gid: uid,
    });
    const runner = new Runner(config, {
      engine,
      capabilities: detectCapabilities({ CPUCfsQuota: true, MemTotal: 8 * 1024 ** 3, NCPU: 4 }, {}),
      realRoot: await resolveRoot(runnerRoot),
      emit: (event) => dialback?.push(event),
      egress: manager,
    });
    const link = new Dialback({
      url: config.hubUrl,
      runnerId: RUNNER_ID,
      secret: RUNNER_SECRET,
      runner,
      log: () => undefined,
    });
    dialback = link;
    link.connect();
    cleanups.push(() => {
      link.close();
      runner.stopTimers();
      return Promise.resolve();
    });

    // What the sandbox's own relay would carry to the proxy: a plain-HTTP request for a host it does not allow.
    const socket = path.join(manager.socketFolder(project.id), SOCKET_NAME);
    const script = [
      "const http = require('node:http');",
      `const request = http.request({ socketPath: ${JSON.stringify(socket)}, method: 'GET', path: 'http://blocked.example/', headers: { host: 'blocked.example' } }, (response) => { process.stdout.write(String(response.statusCode)); response.resume(); });`,
      "request.on('error', (error) => { process.stderr.write(error.message); process.exitCode = 2; });",
      'request.end();',
    ].join(' ');
    let ran: Record<string, unknown> = {};
    await until(
      async () => {
        ran = await app.send({ op: 'sandboxed', projectId: project.id, argv: [process.execPath, '-e', script] });
        return ran['ok'] === true;
      },
      'the runner to link and the sandboxed command to run',
      20_000,
    );
    expect(ran).toMatchObject({ ok: true, egress: true, exitCode: 0, stdout: '403' });
    // It ran in the runner's sandbox (its exec), not beside it.
    expect(engine.execs.some((exec) => exec.argv.includes(script))).toBe(true);

    let page: CodeProjectEgress | null = null;
    await until(
      async () => {
        const listed = await api<CodeProjectEgress>(app, 'GET', `/v1/code/projects/${project.id}/egress`);
        page = listed.status === 200 ? listed.body : null;
        return (page?.items.length ?? 0) > 0;
      },
      'the egress line to reach the log',
      15_000,
    );
    expect(page).toMatchObject({ network: 'custom', enforcement: 'local' });
    expect((page as CodeProjectEgress | null)?.items[0]).toMatchObject({
      method: 'GET',
      host: 'blocked.example',
      port: 80,
      decision: 'refused',
      reason: 'not_allowed',
    });
    link.close();
    for (const sandbox of await runner.list()) await runner.remove(sandbox.sandboxId).catch(() => undefined);
    await app.send({ op: 'stop' });
    await app.stop();
  }, 180_000);

  it('NEGATIVE CONTROL: with runs, ssh-targets and sandbox-egress left out of LOCAL_MODULES, nothing here works', async () => {
    const app = await startEngine(WITHOUT, { scriptArgs: [LEFT_OUT] });
    const project = await newProject(app, 'Without');
    const started = await api<unknown>(app, 'POST', `/v1/projects/${project.id}/runs`, lanRun([]));
    expect(started.status).toBe(404);
    expect((await api<unknown>(app, 'GET', `/v1/code/projects/${project.id}/egress`)).status).toBe(404);
    await app.stop();
  }, 120_000);

  it('MUTANT caught: with the own-ports-and-storage check skipped, a run on this app’s own port starts', async () => {
    const app = await startEngine(MAIN, { args: ['--import', MUTANT] });
    const remote = await pairWorker(app, workerReport().fingerprint);
    const here = await pairWorker(app, hostFingerprint());
    const project = await newProject(app, 'Mutant');
    const refusals = await ownRefusals(app, project, remote, here);
    expect(refusals.takesPort.refused).toBe(false);
    expect(refusals.folder.refused).toBe(false);
    const runs = await api<{ runs: Run[] }>(app, 'GET', `/v1/projects/${project.id}/runs`);
    for (const each of runs.body.runs) await api<Run>(app, 'POST', `/v1/runs/${each.id}/stop`);
    await app.stop();
  }, 180_000);
});
