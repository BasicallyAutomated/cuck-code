/**
 * One hermetic test run (A3.29): `startHermeticRun(spec)` prepares the run's folder (home, temp, the recording shims,
 * the breach log), opens the run's own egress proxy (A4b.3's, ../egress/proxy.ts) with the declared hosts as its
 * allow list (default: none), and answers the shell line that runs a command inside it: in a namespace when this
 * machine can make one (./isolation.ts), else with the environment and the guards only. `finish()` gathers every
 * breach (the guard's log, the shims, the proxy's refusals, the trap over the home), closes the proxy and removes
 * the run's folder.
 *
 * The mutants of scripts/verify/hermetic-runs.ts each replace one dependency: the environment (`env`), the declared
 * hosts (`hosts`) or the namespace probe (`namespace`).
 */
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { EgressLogEntry } from '../egress/log.ts';
import { parsePolicy, type EgressPolicy } from '../egress/policy.ts';
import { EgressProxy } from '../egress/proxy.ts';
import { fold, fromProxy, fromTrap, readLog } from './breaches.ts';
import { hermeticEnv, runLayout } from './env.ts';
import { bwrapArgs, namespaceTool } from './isolation.ts';
import { writeShims } from './shims.ts';
import type { Breach, HermeticSpec, Isolation } from './types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PRELOAD = path.join(here, 'preload.ts');
export const INNER = path.join(here, 'inner.ts');

export interface HermeticDeps {
  readonly env?: typeof hermeticEnv;
  readonly hosts?: (spec: HermeticSpec) => readonly string[];
  readonly namespace?: () => Promise<string | null>;
}

export interface HermeticReport {
  readonly isolation: Isolation;
  readonly breaches: readonly Breach[];
  /** Every request the run's proxy saw (allowed and refused). */
  readonly proxyLog: readonly EgressLogEntry[];
}

export interface HermeticRun {
  readonly isolation: Isolation;
  readonly runDir: string;
  /** The shell line that runs `command` (plus `args`, quoted) inside the run. */
  line(command: string, args?: readonly string[]): string;
  finish(options?: { readonly keep?: boolean }): Promise<HermeticReport>;
}

/** The account's real home: from the password database, never from HOME (which a caller may already have moved). */
export function realHomeOf(): string {
  try {
    return os.userInfo().homedir;
  } catch {
    return os.homedir();
  }
}

const quote = (arg: string): string =>
  process.platform === 'win32' ? `"${arg.replace(/"/g, '""')}"` : `'${arg.replace(/'/g, `'\\''`)}'`;

async function exists(target: string): Promise<boolean> {
  return access(target).then(
    () => true,
    () => false,
  );
}

/** The repository's git directory, when the cwd is a worktree whose metadata lives elsewhere. */
async function gitCommonDir(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await promisify(execFile)('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd,
      timeout: 10_000,
    });
    const dir = stdout.trim();
    return dir === '' ? null : dir;
  } catch {
    return null;
  }
}

/** Tools the run needs to read under the home: Node's install, PATH folders there, corepack's cache. */
async function toolFolders(realHome: string, parentPath: string | undefined): Promise<string[]> {
  const inHome = (dir: string) => path.relative(realHome, dir) !== '' && !path.relative(realHome, dir).startsWith('..');
  const candidates = [
    path.dirname(path.dirname(process.execPath)),
    ...(parentPath ?? '').split(path.delimiter).filter((dir) => path.isAbsolute(dir)),
    process.env['COREPACK_HOME'] ?? path.join(realHome, '.cache', 'node', 'corepack'),
  ];
  const out: string[] = [];
  for (const dir of new Set(candidates.map((entry) => path.resolve(entry)))) {
    if (inHome(dir) && (await exists(dir))) out.push(dir);
  }
  return out;
}

export async function startHermeticRun(spec: HermeticSpec, deps: HermeticDeps = {}): Promise<HermeticRun> {
  const hosts = (deps.hosts ?? ((s: HermeticSpec) => s.hosts))(spec);
  // Strict: a declared host outside the egress grammar (an address, a bare word) refuses the run, never widens it.
  const policy = parsePolicy({ allow: hosts }, 'hermetic.hosts');
  const tool = spec.isolation === 'env' ? null : await (deps.namespace ?? namespaceTool)();
  if (spec.isolation === 'namespace' && tool === null) throw new Error('this machine cannot make a namespace');
  try {
    return await prepare(spec, deps, policy, tool);
  } catch (error) {
    await rm(spec.runDir, { recursive: true, force: true });
    throw error;
  }
}

async function prepare(
  spec: HermeticSpec,
  deps: HermeticDeps,
  policy: EgressPolicy,
  tool: string | null,
): Promise<HermeticRun> {
  const layout = runLayout(path.resolve(spec.runDir));
  const realHome = path.resolve(spec.realHome ?? realHomeOf());
  const trap = path.join(layout.runDir, 'home-trap');
  for (const dir of [layout.home, layout.tmp, layout.runtime, trap]) await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeShims(layout.shims);
  await writeFile(layout.log, '', 'utf8');
  const git = await gitCommonDir(spec.cwd);
  const roots = [path.resolve(spec.cwd), layout.runDir, ...(spec.writable ?? []), ...(git === null ? [] : [git])];
  const readable = [...(spec.readable ?? []), ...(await toolFolders(realHome, process.env['PATH']))];
  const isolation: Isolation = tool === null ? 'env' : 'namespace';

  const proxyLog: EgressLogEntry[] = [];
  let proxy: EgressProxy | null = null;
  let socketDir: string | null = null;
  let socket: string | null = null;
  if (process.platform !== 'win32') {
    socketDir = await mkdtemp(path.join(os.tmpdir().length > 60 ? '/tmp' : os.tmpdir(), 'hm-'));
    socket = path.join(socketDir, 'p.sock');
    proxy = new EgressProxy({ settings: { denyHosts: [], routes: {} }, record: (entry) => proxyLog.push(entry) });
    await proxy.open('run', socket, { sandboxId: path.basename(layout.runDir), projectId: 'hermetic' }, policy);
  }

  const env = (deps.env ?? hermeticEnv)(process.env, {
    layout,
    realHome,
    roots,
    readable,
    hosts: policy.allow,
    preload: PRELOAD,
    ...(spec.env === undefined ? {} : { extra: spec.env }),
  });
  const specPath = path.join(layout.runDir, 'spec.json');
  await writeFile(specPath, JSON.stringify({ cwd: path.resolve(spec.cwd), env, socket }), 'utf8');

  const prefix =
    tool === null
      ? []
      : [
          tool,
          ...bwrapArgs({
            realHome,
            trap,
            tmp: layout.tmp,
            writable: [...roots, ...(socketDir === null ? [] : [socketDir])],
            readable: [...readable, path.dirname(path.dirname(process.execPath)), here, path.dirname(here)],
          }),
          '--chdir',
          path.resolve(spec.cwd),
          '--',
        ];
  // The launcher itself runs with no guard of its own (an outer run's NODE_OPTIONS never reaches it).
  const scrub = process.platform === 'win32' ? 'set "NODE_OPTIONS=" && ' : 'env -u NODE_OPTIONS ';

  return {
    isolation,
    runDir: layout.runDir,
    line(command, args = []) {
      const argv = [...prefix, process.execPath, INNER, specPath, Buffer.from(command, 'utf8').toString('base64')];
      return `${scrub}${[...argv, ...args].map(quote).join(' ')}`;
    },
    async finish(options = {}) {
      await proxy?.closeAll();
      const breaches = fold([
        ...(await readLog(layout.log)),
        ...fromProxy(proxyLog),
        ...(isolation === 'namespace' ? await fromTrap(trap, realHome) : []),
      ]);
      if (options.keep !== true) {
        await rm(layout.runDir, { recursive: true, force: true, maxRetries: 3 });
      }
      if (socketDir !== null) await rm(socketDir, { recursive: true, force: true });
      return { isolation, breaches, proxyLog };
    },
  };
}
