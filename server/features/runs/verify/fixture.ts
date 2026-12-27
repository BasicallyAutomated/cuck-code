/**
 * verify-runs' stack: the whole local engine on this machine (../../../server/features/code/real-stack.ts: a
 * throwaway SQLite file, the launch token, a runner on this machine's Docker socket with the coding image, the sample project), plus a REAL paired
 * worker on the disposable VM (`scratch-vm`): the CLI bundle copied there, paired with a one-time code over a reverse
 * SSH tunnel to the server's loopback port (so nothing opens a port on either machine), started with one `--root`.
 *
 * Everything it makes is found again by name and removed by `stop()`: the sandboxes (by the runner's label), the
 * worker's processes and folder on the VM (by its folder's path), the tunnel, the server and its database.
 */
import { execFile, execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Run, StartRunRequest } from '../../../../src/api/contract/runs.ts';
import { rig } from '../../../../scripts/private-infra-rigs.ts';
import { startCodeStack, type CodeStack } from '../../code/real-stack.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

export const SCRATCH = process.env['RUNS_WORKER_HOST'] ?? rig('RIG_SCRATCH');
/** The worker's whole footprint on the VM (its config, state, journal and the one root sessions may open in). */
export const REMOTE = '/tmp/verify-runs-worker';
export const REMOTE_ROOT = `${REMOTE}/root`;
/** The runner label every sandbox of the stack carries. */
const RUNNER_LABEL = 'cc.runner=code-stack-1';

const ENV = [
  `XDG_CONFIG_HOME=${REMOTE}/xdg/config`,
  `XDG_STATE_HOME=${REMOTE}/xdg/state`,
  `XDG_DATA_HOME=${REMOTE}/xdg/data`,
  `XDG_CACHE_HOME=${REMOTE}/xdg/cache`,
].join(' ');

const execFileAsync = promisify(execFile);

/**
 * One command on the VM. Asynchronous on purpose: the server runs in THIS process, and a synchronous child would stop
 * its event loop, so the worker's handshake (and every request a run makes) would wait on it and time out.
 */
/** `[m]arker`: matches the marker, never the command line of the shell that runs the pgrep or pkill. */
export const selfless = (marker: string): string => `[${marker.slice(0, 1)}]${marker.slice(1)}`;

export async function ssh(command: string, timeoutMs = 60_000): Promise<string> {
  const { stdout } = await execFileAsync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', SCRATCH, command], {
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  return stdout;
}

export interface RunsStack {
  readonly stack: CodeStack;
  readonly token: string;
  readonly userId: string;
  readonly machineId: string;
  /** One call as the signed-in person; the body is the parsed JSON, as unknown (each caller says what it expects). */
  api(method: string, route: string, body?: unknown): Promise<{ readonly status: number; readonly body: unknown }>;
  /** Starts a run of the sample project; throws unless the server took it. */
  start(request: StartRunRequest): Promise<Run>;
  /** Waits until the run ended (or `ms` passed). */
  settled(runId: string, ms: number): Promise<Run>;
  /** Processes whose command line holds `marker`: on this machine (sandboxes' included) and on the VM. */
  processes(marker: string): Promise<{ readonly here: number; readonly scratch: number }>;
  /** This stack's sandboxes, running or not (`docker ps -a`, by the runner's label). */
  containers(): readonly string[];
  stop(): Promise<void>;
}

function cliBundle(): string {
  const bundle = path.join(REPO_ROOT, 'packages/cli/dist/cli.js');
  if (!existsSync(bundle) || process.env['RUNS_REBUILD_CLI'] === '1')
    execFileSync(process.execPath, [path.join(REPO_ROOT, 'packages/cli/build.ts')], {
      stdio: 'inherit',
      cwd: REPO_ROOT,
    });
  return bundle;
}

const count = (text: string): number => text.split('\n').filter((line) => line.trim() !== '').length;

export async function startRunsStack(
  /** The server's port and the browser origins it allows (multiplayer-3m's live capture through the app). */
  options: { readonly port?: number; readonly corsOrigins?: readonly string[] } = {},
): Promise<RunsStack> {
  const bundle = cliBundle();
  const stack = await startCodeStack(options);
  const children: ChildProcess[] = [];
  const port = Number(new URL(stack.url).port);
  const remotePort = 40_000 + Math.floor(Math.random() * 10_000);
  const token = stack.token;
  const { userId } = await stack.principal();
  const api: RunsStack['api'] = async (method, route, body) => {
    const response = await fetch(`${stack.url}${route}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
  };
  const stopWorker = async () => {
    // The VM gone means nothing of ours runs there.
    await ssh(`pkill -f '${selfless(`${REMOTE}/cli.js`)}' || true; rm -rf '${REMOTE}'`).catch(() => undefined);
  };
  const stop = async () => {
    await stopWorker();
    for (const child of children) child.kill('SIGTERM');
    await stack.stop();
  };
  try {
    await stopWorker();
    await ssh(
      `mkdir -p '${REMOTE_ROOT}' '${REMOTE}/xdg/config' '${REMOTE}/xdg/state' '${REMOTE}/xdg/data' '${REMOTE}/xdg/cache'`,
    );
    execFileSync('scp', ['-q', '-o', 'BatchMode=yes', bundle, `${SCRATCH}:${REMOTE}/cli.js`], { timeout: 120_000 });
    // The worker dials the server through the VM's loopback: the tunnel carries it back to this machine's loopback.
    const tunnel = spawn(
      'ssh',
      [
        '-N',
        '-o',
        'BatchMode=yes',
        '-o',
        'ExitOnForwardFailure=yes',
        '-o',
        'ServerAliveInterval=15',
        '-R',
        `127.0.0.1:${String(remotePort)}:127.0.0.1:${String(port)}`,
        SCRATCH,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    children.push(tunnel);
    let tunnelLog = '';
    tunnel.stderr.on('data', (chunk: Buffer) => {
      tunnelLog += chunk.toString();
    });
    tunnel.on('exit', (code) => {
      tunnelLog += ` [exited ${String(code)}]`;
    });
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const code = await api('POST', '/v1/machines/pairing-codes');
    if (code.status !== 200) throw new Error(`pairing code: ${String(code.status)}`);
    const hub = `http://127.0.0.1:${String(remotePort)}`;
    // The tunnel is up before the worker dials: the server answers through it (an HTTP status, any).
    for (let tries = 0; ; tries += 1) {
      const status = (await ssh(`curl -s -m 5 -o /dev/null -w '%{http_code}' '${hub}/v1/auth/session' || true`)).trim();
      if (/^[1-5]\d\d$/.test(status)) break;
      if (tries > 20)
        throw new Error(`the tunnel to ${stack.url} does not answer (${status}; ssh: ${tunnelLog || 'running'})`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await ssh(
      `cd '${REMOTE}' && ${ENV} node cli.js worker pair '${(code.body as { code: string }).code}' --hub '${hub}' --name verify-runs`,
    );
    const worker = spawn(
      'ssh',
      [
        '-o',
        'BatchMode=yes',
        SCRATCH,
        `cd '${REMOTE}' && exec env ${ENV} node '${REMOTE}/cli.js' worker run --root '${REMOTE_ROOT}'`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    children.push(worker);
    let workerLog = '';
    const keep = (chunk: Buffer) => {
      workerLog = (workerLog + chunk.toString()).slice(-2000);
    };
    worker.stdout.on('data', keep);
    worker.stderr.on('data', keep);
    let machineId: string | null = null;
    for (let waited = 0; machineId === null; waited += 500) {
      if (waited > 60_000) throw new Error(`the worker on the VM did not connect: ${workerLog}`);
      // The database is this run's own: the one machine paired in it is the VM's worker (its name is its report's).
      const list = (await api('GET', '/v1/machines')).body as {
        machines: { id: string; online: boolean; isHubHost: boolean }[];
      };
      machineId = list.machines.find((machine) => machine.online && !machine.isHubHost)?.id ?? null;
      if (machineId === null) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const enabled = await api('PATCH', `/v1/machines/${machineId}`, { workerEnabled: true });
    if (enabled.status !== 200) throw new Error(`opt-in: ${String(enabled.status)}`);
    const id = machineId;
    return {
      stack,
      token,
      userId,
      machineId: id,
      api,
      async start(request) {
        const started = await api('POST', `/v1/projects/${stack.project.id}/runs`, request);
        if (started.status !== 200) throw new Error(`start: ${String(started.status)} ${JSON.stringify(started.body)}`);
        return started.body as Run;
      },
      async settled(runId, ms) {
        const deadline = Date.now() + ms;
        for (;;) {
          const run = (await api('GET', `/v1/runs/${runId}`)).body as Run;
          if (!['starting', 'running', 'collecting'].includes(run.state) || Date.now() > deadline) return run;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      },
      async processes(marker) {
        const pattern = selfless(marker);
        const here = spawnSync('pgrep', ['-f', '-a', pattern], { encoding: 'utf8' }).stdout;
        const scratch = await ssh(`pgrep -f -a '${pattern}' || true`);
        return { here: count(here), scratch: count(scratch) };
      },
      containers() {
        const out = execFileSync(
          'docker',
          ['ps', '-a', '--filter', `label=${RUNNER_LABEL}`, '--format', '{{.Names}}'],
          {
            encoding: 'utf8',
          },
        );
        return out.split('\n').filter((line) => line.trim() !== '');
      },
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
