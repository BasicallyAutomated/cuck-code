/**
 * Test fixture: a real worker on the DISPOSABLE target (the scratch VM, the `scratch-vm` SSH alias; never the build host, the CI VM or the
 * Windows PC). The command line is built as its one-file bundle, copied there, paired with a one-time code and run
 * as `worker run`, dialling the hub through an SSH reverse tunnel (the target reaches the hub at its own
 * 127.0.0.1:<port>), so nothing on the LAN is opened. Test-only: nothing in the server imports it.
 *
 *   CC_REMOTE_WORKER=$RIG_SCRATCH   use it (the proofs run the in-process worker otherwise)
 *
 * After the run, roll the target back: `ssh $RIG_HYPERVISOR qm rollback $RIG_SCRATCH_VMID clean`.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { REPO_ROOT } from '../../../scripts/lib/paths.ts';
import { rig } from '../../../scripts/private-infra-rigs.ts';
import type { TestServer } from '../../test/harness.ts';
import { until } from './fixture.ts';
import { createPairingCode } from './pairing.ts';
import type { MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';

/** The one target this fixture may use: the scratch VM's ssh alias (RIG_SCRATCH, scripts/private-infra-rigs.ts). */
const TARGETS = new Set([rig('RIG_SCRATCH')]);
/** Every worker this fixture starts gets a folder of its own under here (several suites may run at once). */
const BASE = '/tmp/cc36-worker';

export const remoteTarget = (): string | null => {
  const target = process.env['CC_REMOTE_WORKER'];
  if (target === undefined || target === '') return null;
  if (!TARGETS.has(target)) throw new Error(`CC_REMOTE_WORKER may only name the disposable target, not ${target}`);
  return target;
};

const ssh = (target: string, command: string): string =>
  execFileSync('ssh', ['-o', 'BatchMode=yes', target, command], { encoding: 'utf8', timeout: 60_000 }).trim();

export interface RemoteWorker {
  readonly machineId: string;
  /** This worker's folder on the target (its bundle, config, state and root). */
  readonly dir: string;
  /** The folder sessions may use there (`--root`). */
  readonly root: string;
  /** Runs a shell command on the target (checks from outside the tool host). */
  readonly sh: (command: string) => string;
  /** What `worker run` printed so far (its log). */
  readonly output: () => string;
  readonly stop: () => void;
}

/** Builds and copies the bundle, pairs it for `ownerId`, and keeps `worker run` going until `stop`. */
export async function remoteWorker(
  target: string,
  t: TestServer,
  machines: MachinesService,
  ownerId: string,
  hubPort: number,
  options: {
    readonly allowScreen?: boolean;
    readonly env?: string;
    /** A runner configuration over the target's own engine, given the worker's root (`worker run --sandbox-config`). */
    readonly sandboxConfig?: (root: string) => unknown;
  } = {},
): Promise<RemoteWorker> {
  const out = await mkdtemp(path.join(tmpdir(), 'cc36-cli-'));
  const DIR = `${BASE}/${randomUUID().slice(0, 8)}`;
  // Matches this worker's processes only (the bracket keeps the pattern from matching the shell that runs pkill).
  const mine = `'[${DIR.slice(1, 2)}]${DIR.slice(2)}/'`;
  execFileSync(process.execPath, [path.join(REPO_ROOT, 'packages/cli/build.ts'), '--outdir', out], {
    cwd: REPO_ROOT,
    stdio: 'ignore',
    timeout: 300_000,
  });
  ssh(target, `mkdir -p ${DIR}/root ${DIR}/cfg ${DIR}/state`);
  if (options.sandboxConfig !== undefined) {
    const config = Buffer.from(JSON.stringify(options.sandboxConfig(`${DIR}/root`))).toString('base64');
    ssh(target, `echo ${config} | base64 -d > ${DIR}/runner.json`);
  }
  const sandbox = options.sandboxConfig === undefined ? '' : ` --sandbox-config ${DIR}/runner.json`;
  execFileSync('scp', ['-q', '-o', 'BatchMode=yes', path.join(out, 'cli.js'), `${target}:${DIR}/cli.js`], {
    timeout: 120_000,
  });
  const db = t.built.services.db.$extendTables<MachinesTables>();
  const { code } = await createPairingCode(db, ownerId, t.now());
  const remotePort = 20_000 + Math.floor(Math.random() * 20_000);
  const hub = `http://127.0.0.1:${String(remotePort)}`;
  const env = `XDG_CONFIG_HOME=${DIR}/cfg XDG_STATE_HOME=${DIR}/state ${options.env ?? ''}`;
  const run =
    `cd ${DIR} && env ${env} node cli.js worker pair ${code} --hub ${hub} --name scratch-worker && ` +
    `exec env ${env} timeout 1800 node cli.js worker run --root ${DIR}/root${sandbox}${options.allowScreen === true ? ' --allow-screen' : ''}`;
  const child: ChildProcess = spawn(
    'ssh',
    [
      '-o',
      'BatchMode=yes',
      '-o',
      'ExitOnForwardFailure=yes',
      '-R',
      `${String(remotePort)}:127.0.0.1:${String(hubPort)}`,
      target,
      run,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  child.stdout?.on('data', (chunk: Buffer) => (log += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (log += chunk.toString()));
  let machineId = '';
  await until(
    async () => {
      if (child.exitCode !== null) throw new Error(`the remote worker stopped: ${log.slice(-600)}`);
      const owned = (await machines.listWithLevels(ownerId)).find(({ machine }) => machine.ownerId === ownerId);
      machineId = owned?.machine.id ?? '';
      return machineId !== '' && machines.isConnected(machineId);
    },
    `the remote worker to pair and connect (${log.slice(-400)})`,
    90_000,
  );
  return {
    machineId,
    dir: DIR,
    root: `${DIR}/root`,
    sh: (command) => ssh(target, command),
    output: () => log,
    stop: () => {
      child.kill('SIGTERM');
      try {
        ssh(target, `pkill -f ${mine} || true`);
      } catch {
        // The target may already be gone (rolled back): nothing to stop there.
      }
    },
  };
}
