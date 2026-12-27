/**
 * The two machines of the Build Program proof, as the dispatcher's exec port: the SERVER HOST (this machine, which
 * holds the integration branch: jobs run in its tree) and a WORKER reached over SSH (the disposable scratch VM,
 * RIG_SCRATCH). A worker job is the explicit collect the machines design calls for: the integration branch is pushed to the
 * worker's tree, the step runs there, and the lane's branch is fetched back. The worker's tree is a plain clone with
 * a detached HEAD, so pushes into it never hit a checked-out branch.
 */
import { spawn } from 'node:child_process';
import type {
  DispatchJob,
  DispatchMachine,
} from '../../../server/features/workflows/templates/build-program/dispatch.ts';

export interface ExecOutcome {
  readonly exitCode: number;
  readonly output: string;
}

export function sh(command: string, args: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
  return new Promise<ExecOutcome>((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    child.on('error', (error) => {
      resolve({ exitCode: -1, output: `${err}${String(error)}` });
    });
    // Stderr first: the step's JSON line is the last line of its stdout, so it stays last.
    child.on('close', (code) => {
      resolve({ exitCode: code ?? -1, output: `${err}${out}` });
    });
  });
}

export interface WorkerSpec {
  readonly id: string;
  readonly ssh: string;
  /** The worker's tree, relative to its home (`bp-cc92/<run>/home`). */
  readonly home: string;
}

const quote = (word: string): string => `'${word.replaceAll("'", "'\\''")}'`;

export function machineExec(
  hostId: string,
  hostRoot: string,
  integration: string,
  worker: WorkerSpec | null,
  sshControl: string,
) {
  const gitEnv = {
    ...process.env,
    GIT_SSH_COMMAND: `ssh -o BatchMode=yes -o ControlMaster=auto -o ControlPersist=120 -o ControlPath=${sshControl}`,
  };
  let gitQueue: Promise<unknown> = Promise.resolve();
  /** Pushes and fetches to the worker one at a time (two at once fight over the ref locks). */
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = gitQueue.then(work, work);
    gitQueue = next.catch(() => undefined);
    return next;
  };
  let ready: Promise<void> | null = null;
  const url = worker === null ? '' : `${worker.ssh}:${worker.home}`;
  const sshArgs = (command: string): string[] => [
    '-o',
    'BatchMode=yes',
    '-o',
    'ControlMaster=auto',
    '-o',
    'ControlPersist=120',
    '-o',
    `ControlPath=${sshControl}`,
    worker?.ssh ?? '',
    command,
  ];
  const prepare = (): Promise<void> => {
    ready ??= (async () => {
      const made = await sh(
        'ssh',
        sshArgs(`mkdir -p ${quote(worker?.home ?? '')} && git init -q ${quote(worker?.home ?? '')}`),
      );
      if (made.exitCode !== 0) throw new Error(`the worker's tree could not be made: ${made.output}`);
    })();
    return ready;
  };
  return async (machine: DispatchMachine, job: DispatchJob): Promise<ExecOutcome> => {
    const env = { ...process.env, BP_MACHINE: machine.id, BP_MACHINE_NOTES: machine.notes.join(' | ') };
    const [command, ...args] = job.argv;
    if (command === undefined) return { exitCode: 2, output: 'no command' };
    if (machine.id === hostId) return sh(command, args, { cwd: hostRoot, env });
    if (worker?.id !== machine.id) return { exitCode: 2, output: `no such machine: ${machine.id}` };
    await prepare();
    const push = await serial(() =>
      sh('git', ['-C', hostRoot, 'push', '-q', '--force', url, `refs/heads/${integration}:refs/heads/${integration}`], {
        env: gitEnv,
      }),
    );
    if (push.exitCode !== 0)
      return { exitCode: push.exitCode, output: `the push to ${machine.id} failed: ${push.output}` };
    const remote = [
      `cd ${quote(worker.home)}`,
      `flock .bp.lock git checkout -q --detach ${quote(integration)}`,
      `BP_MACHINE=${quote(machine.id)} BP_MACHINE_NOTES=${quote(machine.notes.join(' | '))} ${[command, ...args].map(quote).join(' ')}`,
    ].join(' && ');
    const ran = await sh('ssh', sshArgs(remote));
    if (job.lane !== null) {
      const branch = `refs/heads/lane/${job.lane}`;
      const fetched = await serial(() =>
        sh('git', ['-C', hostRoot, 'fetch', '-q', url, `+${branch}:${branch}`], { env: gitEnv }),
      );
      if (fetched.exitCode !== 0 && ran.exitCode === 0)
        return {
          exitCode: fetched.exitCode,
          output: `the lane could not be collected from ${machine.id}: ${fetched.output}`,
        };
    }
    return ran;
  };
}
