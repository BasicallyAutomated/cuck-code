/**
 * multiplayer-3m's Windows worker (ledger A4.6): a person's Windows PC, user-space only, through the dispatcher's
 * `run --class windows` under its owner-present limits (never its apps or settings). The job's folder is the worker's
 * whole install: the one-file command line and a small job that pairs it with this run's server through an SSH
 * reverse tunnel (the PC reaches the server at its own 127.0.0.1, nothing on the LAN is opened) and runs
 * `worker run --root` (the Node host, Direct). The pattern is the Job Object proof's
 * (server/features/machines/job-object-target.test.ts).
 *
 * The tunnel is also the negative control's switch: cutting it drops the worker's connection mid-run; opening it
 * again lets the worker come back, so the server's teardown reaches the machine and its leftovers can be counted from
 * the server itself. The job stops its worker, counts what of the run is left on the PC, forgets its key and ends
 * once the tunnel has been gone for a minute (rq then deletes its folder).
 *
 *   CC_WINDOWS_WORKER_SSH=<user@host>   the PC's ssh destination (docs/architecture/machines.md); no default
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rig } from '../../../../scripts/private-infra-rigs.ts';
import type { RunsStack } from './fixture.ts';

const RQ = rig('RIG_DISPATCHER');
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

/** The job on the PC (plain JavaScript: nothing else is installed there for it). */
const JOB = String.raw`
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
const [hubPort, codePort, secret] = process.argv.slice(2);
const here = process.cwd();
const env = { ...process.env, APPDATA: path.join(here, 'appdata'), LOCALAPPDATA: path.join(here, 'localappdata') };
const cli = (...args) => spawnSync(process.execPath, [path.join(here, 'cli.js'), 'worker', ...args], { env, stdio: 'inherit' });
const root = path.join(here, 'root');
mkdirSync(root, { recursive: true });
const ask = (what) => fetch('http://127.0.0.1:' + codePort + '/' + what + '/' + secret + '?root=' + encodeURIComponent(root) + '&node=' + encodeURIComponent(process.execPath));
const code = await (await ask('code')).text();
const marker = await (await ask('marker')).text();
if (cli('pair', code, '--hub', 'http://127.0.0.1:' + hubPort, '--name', 'studio-pc').status !== 0) process.exit(4);
const worker = spawn(process.execPath, [path.join(here, 'cli.js'), 'worker', 'run', '--root', root], { env, stdio: 'inherit' });
const deadline = Date.now() + 40 * 60 * 1000;
let misses = 0;
while (misses < 12 && Date.now() < deadline && worker.exitCode === null) {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  try { misses = (await ask('alive')).ok ? 0 : misses + 1; } catch { misses += 1; }
}
spawnSync('taskkill', ['/T', '/F', '/PID', String(worker.pid)], { stdio: 'ignore' });
const count = spawnSync('powershell', ['-NoProfile', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*" + marker + "*' }).Count"], { encoding: 'utf8' });
console.log('cc90 job: node processes of the run left on the PC: ' + String(count.stdout).trim());
cli('forget');
console.log('cc90 job: worker stopped and forgotten');
`;

export interface PcWorker {
  readonly machineId: string;
  /** The worker's `--root` on the PC (a role's workdir). */
  readonly root: string;
  /** The PC's Node, by full path (a session's PATH is the host's scrubbed one). */
  readonly node: string;
  /** Cuts the tunnel: the worker's connection drops (the negative control). */
  cut(): void;
  /** Opens the tunnel again (the worker reconnects). */
  restore(): void;
  /** The job's output so far. */
  log(): string;
  /** Ends the job (tunnel closed, the job stops its worker and forgets it) and answers its last output. */
  stop(): Promise<string>;
}

export async function startPcWorker(stack: RunsStack, destination: string, marker: string): Promise<PcWorker> {
  const secret = randomBytes(16).toString('hex');
  let root = '';
  let node = 'node';
  const codes: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const [, what, given] = url.pathname.split('/');
    if (given !== secret) return void res.writeHead(404).end();
    if (what === 'alive') return void res.end('yes');
    if (what === 'marker') return void res.end(marker);
    root = url.searchParams.get('root') ?? '';
    node = url.searchParams.get('node') ?? 'node';
    void stack.api('POST', '/v1/machines/pairing-codes').then(({ body }) => res.end((body as { code: string }).code));
  });
  await new Promise<void>((resolve) => codes.listen(0, '127.0.0.1', resolve));
  const hubPort = Number(new URL(stack.stack.url).port);
  const codePort = (codes.address() as AddressInfo).port;
  const remoteHub = 20_000 + Math.floor(Math.random() * 20_000);
  const remoteCodes = remoteHub + 1;
  // Every tunnel this made (at most one alive): `restore` replaces the one `cut` killed, `stop` ends them all.
  const tunnels: ChildProcess[] = [];
  const open = (): void => {
    for (const old of tunnels) if (old.exitCode === null) old.kill('SIGKILL');
    tunnels.push(
      spawn('ssh', [
        '-N',
        '-o',
        'BatchMode=yes',
        '-o',
        'ExitOnForwardFailure=yes',
        '-o',
        'ServerAliveInterval=5',
        '-R',
        `127.0.0.1:${String(remoteHub)}:127.0.0.1:${String(hubPort)}`,
        '-R',
        `127.0.0.1:${String(remoteCodes)}:127.0.0.1:${String(codePort)}`,
        destination,
      ]),
    );
  };
  const closeAll = (signal: NodeJS.Signals): void => {
    for (const tunnel of tunnels) if (tunnel.exitCode === null) tunnel.kill(signal);
  };
  open();
  const stage = mkdtempSync(path.join(tmpdir(), 'cc90-winjob-'));
  copyFileSync(path.join(REPO_ROOT, 'packages/cli/dist/cli.js'), path.join(stage, 'cli.js'));
  writeFileSync(path.join(stage, 'job.mjs'), JOB);
  const job = spawn(RQ, [
    'run',
    '--class',
    'windows',
    '--tier',
    'T1',
    '--mem',
    '2',
    '--name',
    'cc90:mp3m-studio-pc',
    '--cwd',
    stage,
    '--',
    'node',
    'job.mjs',
    String(remoteHub),
    String(remoteCodes),
    secret,
  ]);
  let jobLog = '';
  job.stdout.on('data', (chunk: Buffer) => (jobLog += chunk.toString()));
  job.stderr.on('data', (chunk: Buffer) => (jobLog += chunk.toString()));
  let machineId = '';
  for (let waited = 0; machineId === ''; waited += 1_000) {
    if (job.exitCode !== null) throw new Error(`the windows job ended: ${jobLog.slice(-1500)}`);
    // rq may queue it behind the PC's owner-present limits: wait as long as a wave would.
    if (waited > 55 * 60_000) throw new Error(`the Windows PC did not pair: ${jobLog.slice(-1500)}`);
    const list = (await stack.api('GET', '/v1/machines')).body as {
      machines: { id: string; online: boolean; isHubHost: boolean; os: string }[];
    };
    machineId =
      list.machines.find((machine) => machine.online && machine.id !== stack.machineId && machine.os === 'windows')
        ?.id ?? '';
    if (machineId === '') await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  const enabled = await stack.api('PATCH', `/v1/machines/${machineId}`, { workerEnabled: true });
  if (enabled.status !== 200) throw new Error(`opt-in: ${String(enabled.status)}`);
  const id = machineId;
  return {
    machineId: id,
    root,
    node,
    cut: () => {
      closeAll('SIGKILL');
    },
    restore: open,
    log: () => jobLog,
    async stop() {
      await stack.api('DELETE', `/v1/machines/${id}`).catch(() => undefined);
      // Closing the tunnel is the job's signal to stop its worker, count what is left and end (rq deletes its folder).
      closeAll('SIGTERM');
      if (job.exitCode === null) {
        const ended = new Promise((resolve) => job.once('exit', resolve));
        const timer = setTimeout(() => {
          job.kill('SIGINT');
        }, 240_000);
        await ended;
        clearTimeout(timer);
      }
      await new Promise<void>((resolve) => {
        codes.close(() => {
          resolve();
        });
      });
      rmSync(stage, { recursive: true, force: true });
      return jobLog.slice(-3000);
    },
  };
}
