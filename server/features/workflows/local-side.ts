/**
 * Where a workflow's code and checks run in LOCAL mode (L.6): a sandbox on THIS machine. There is no sandbox runner
 * in the local app, so each pass and each check is one process in bubblewrap's namespace (the same sandbox the
 * agent's commands use, ../sessions/local-sandbox.ts): no network, the machine's file system read-only, a fresh
 * `/tmp`, and the project's folder mounted at `/work` as a runner's sandbox mounts it, so a workflow sees the same
 * paths on both. `node` is the engine's own Node (the desktop app ships one; nothing else may be on the PATH).
 *
 * A workflow's code runs ONLY in a sandbox (the runner refuses any other code host), so a machine whose commands run
 * directly (LOCAL_SANDBOX=off) or that cannot make the namespace (not Linux, AppArmor, a container) runs no workflow
 * and says why, instead of running generated code with the person's whole machine.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VerifyNeed, VerifyStepResult } from '@cuckcode/agent-runtime/workflows';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { sandboxChoice } from '../sessions/local-sandbox.ts';
import type { OpenProject } from '../code/workspace.ts';
import type { SandboxSide } from './code-host.ts';

const WORK = '/work';
const PASS_TIMEOUT_SECONDS = 120;
const DEFAULT_CHECK_SECONDS = 600;
const OUTPUT_TAIL = 8 * 1024;
/** What one process may print before the rest is dropped (a pass answers in a few kilobytes). */
const OUTPUT_LIMIT = 16 * 1024 * 1024;
/** The record's name for this machine's sandbox (there is no runner id in local mode). */
export const LOCAL_MACHINE = 'local';

export interface ExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

/** Top-level folders the sandbox makes afresh instead of showing the machine's. */
const FRESH = new Set(['proc', 'dev', 'tmp', 'work']);

/**
 * The machine's top level, read-only, one entry at a time: bubblewrap's root starts as an empty tmpfs, so `/work`
 * can be made in it (a read-only bind of `/` itself would leave nowhere to mount it). Symlinks (`/bin` to `usr/bin`)
 * are made as symlinks.
 */
function machineRoot(): string[] {
  const args: string[] = [];
  for (const entry of readdirSync('/', { withFileTypes: true })) {
    if (FRESH.has(entry.name)) continue;
    const at = `/${entry.name}`;
    if (entry.isSymbolicLink()) args.push('--symlink', readlinkSync(at), at);
    else if (entry.isDirectory()) args.push('--ro-bind', at, at);
  }
  return args;
}

/** bubblewrap's arguments: the project's folder at /work, the command run from `cwd` (a path below /work). */
export function localSandboxArgs(dir: string, cwd: string, tmp: string | null = null): string[] {
  return [
    '--die-with-parent',
    '--unshare-net',
    ...machineRoot(),
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    ...(tmp === null ? ['--tmpfs', '/tmp'] : ['--bind', tmp, '/tmp']),
    '--dir',
    WORK,
    '--bind',
    dir,
    WORK,
    '--chdir',
    cwd,
  ];
}

function runProcess(command: string, args: readonly string[], timeoutSeconds: number): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env['PATH'] ?? '' } });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const keep = (into: 'out' | 'err') => (chunk: Buffer) => {
      if (into === 'out' && stdout.length < OUTPUT_LIMIT) stdout += chunk.toString('utf8');
      if (into === 'err' && stderr.length < OUTPUT_LIMIT) stderr += chunk.toString('utf8');
    };
    child.stdout.on('data', keep('out'));
    child.stderr.on('data', keep('err'));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutSeconds * 1000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 137, stdout, stderr, timedOut });
    });
  });
}

/** A folder below /work, refused when it climbs out. */
function workDir(cwd: string | null): string {
  if (cwd === null || cwd === '' || cwd === '.') return WORK;
  const parts = cwd.split('/').filter((part) => part !== '' && part !== '.');
  if (cwd.startsWith('/') || parts.includes('..') || cwd.includes('\0'))
    throw new HttpError('validation', 'A check runs in a folder inside the project.');
  return `${WORK}/${parts.join('/')}`;
}

/** The sandbox tool, or the reason this machine runs no workflow. */
async function sandboxTool(services: AppServices): Promise<string> {
  const choice = await sandboxChoice(services.config.LOCAL_SANDBOX);
  if (choice.kind === 'sandboxed') return choice.tool;
  throw new HttpError(
    'unavailable',
    choice.reason === 'off'
      ? 'Workflows run only in a sandbox, and this machine runs commands without one (LOCAL_SANDBOX=off).'
      : 'Workflows run only in a sandbox, and this machine cannot make one (bubblewrap is missing or refused).',
    { retryable: false },
  );
}

export function localSandboxSide(services: AppServices, project: OpenProject): SandboxSide {
  let used = false;
  // One /tmp for the whole run, so a kit written by one exec is there for the next (removed by `dispose`).
  let tmp: string | null = null;
  const exec = async (argv: readonly string[], cwd: string, timeoutSeconds: number): Promise<ExecResult> => {
    const tool = await sandboxTool(services);
    const [first, ...rest] = argv;
    if (first === undefined) throw new HttpError('validation', 'A command needs a program to run.');
    used = true;
    tmp ??= mkdtempSync(join(tmpdir(), 'cc-wf-tmp-'));
    const program = first === 'node' ? process.execPath : first;
    return runProcess(tool, [...localSandboxArgs(project.dir, cwd, tmp), '--', program, ...rest], timeoutSeconds);
  };
  return {
    sandboxId: () => (used ? `${LOCAL_MACHINE}:${project.id}` : null),
    machine: LOCAL_MACHINE,
    dispose: () => {
      if (tmp !== null) rmSync(tmp, { recursive: true, force: true });
      tmp = null;
    },
    exec: (argv, cwd, timeoutSeconds) => exec(argv, cwd, timeoutSeconds),
    code: {
      kind: 'sandbox',
      async run(argv) {
        const result = await exec(argv, WORK, PASS_TIMEOUT_SECONDS);
        return {
          stdout: result.stdout,
          stderr: result.timedOut
            ? `the pass ran past ${String(PASS_TIMEOUT_SECONDS)} s\n${result.stderr}`
            : result.stderr,
          exitCode: result.exitCode,
        };
      },
    },
    async verify(need: VerifyNeed): Promise<VerifyStepResult> {
      const result = await exec(need.command, workDir(need.cwd), need.timeoutSeconds ?? DEFAULT_CHECK_SECONDS);
      const output = `${result.stdout}${result.stderr === '' ? '' : `\n${result.stderr}`}`;
      return {
        ok: result.exitCode === 0 && !result.timedOut,
        exitCode: result.exitCode,
        output: output.length > OUTPUT_TAIL ? output.slice(-OUTPUT_TAIL) : output,
      };
    },
  };
}
