/**
 * The warm build (A3.18, A2.8's "runner build job"): a project's cached image, made from its base image, its
 * devcontainer's env and onCreateCommand, its remembered setup and its installed manifests, then committed.
 *
 * It runs in a BUILD container, never in the sandbox, with its own rules:
 *  - root on a writable file system (installs need it), with only the capabilities package managers use
 *    (chown, dac_override, fowner, fsetid, setuid, setgid), no-new-privileges, and the profile's memory and pids caps;
 *  - NO mount at all: the project's manifests are copied in through the engine's archive endpoint (./tar.ts);
 *  - the project's egress network (../egress/networks.ts: internal, isolated) or none: its only way out is the relay
 *    to the runner's egress proxy, under the project's policy, so every download is decided and logged like the
 *    sandbox's own; the proxy variables are given to each command, never baked into the image;
 *  - a build that needs a download with no network fails with that reason (`needs_network`), nothing is opened.
 *
 * `BuildNetwork` and `buildBody` are the seams the warm verify's mutant replaces (a plain bridge network: a build with
 * a direct path out, which the verify must catch from the proxy log).
 */
import type { EngineClient, ExecResult } from '../engine.ts';
import { LABELS } from '../template.ts';
import { KEEPALIVE } from '../template.ts';
import type { BuildCommand } from './devcontainer.ts';
import type { ImageEngine } from './image-engine.ts';
import { buildArgv, type SetupStep } from './setup.ts';
import { tarOf } from './tar.ts';

export const BUILD_PREFIX = 'cc-warm-build-';
export const WARM_ROLE = 'warm-image';
export const BUILD_ROLE = 'warm-build';
export const ROLE_LABEL = 'cc.role';
export const WARM_LABELS = {
  key: 'cc.warm.key',
  setup: 'cc.warm.setup',
  base: 'cc.warm.base',
  builtAt: 'cc.warm.built-at',
} as const;
/** Where the installed manifests are copied to inside the build. */
export const WARM_DIR = '/opt/cc-warm';
export const NODE_MODULES = `${WARM_DIR}/node/node_modules`;

export type BuildNetwork =
  { readonly kind: 'none' } | { readonly kind: 'egress'; readonly name: string; readonly env: readonly string[] };

export interface BuildPlan {
  readonly runnerId: string;
  readonly projectId: string;
  readonly key: string;
  readonly baseRef: string;
  readonly env: Readonly<Record<string, string>>;
  readonly onCreate: readonly BuildCommand[];
  readonly setup: readonly SetupStep[];
  readonly installed: Readonly<Record<string, string>>;
  readonly memoryBytes: number;
  readonly pids: number;
  readonly network: BuildNetwork;
  /** Seconds each command may run. */
  readonly commandSeconds: number;
}

export interface BuildOutcome {
  readonly imageId: string;
  readonly ms: number;
  readonly steps: number;
}

export class BuildFailed extends Error {
  override readonly name = 'BuildFailed';
  readonly kind: 'needs_network' | 'step_failed' | 'engine';
  constructor(kind: BuildFailed['kind'], message: string) {
    super(message);
    this.kind = kind;
  }
}

const BASE_ENV = ['HOME=/root', 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'];

/** The argv list a plan runs, in order (onCreateCommand, the setup, the installed manifests). */
export function buildCommands(
  plan: Pick<BuildPlan, 'onCreate' | 'setup' | 'installed'>,
): readonly (readonly string[])[] {
  const out: (readonly string[])[] = [];
  for (const command of plan.onCreate) out.push('shell' in command ? ['/bin/sh', '-c', command.shell] : command.argv);
  for (const step of plan.setup) out.push(buildArgv(step));
  if (plan.installed['requirements.txt'] !== undefined) {
    out.push(['pip', 'install', '--no-cache-dir', '--disable-pip-version-check', '-r', `${WARM_DIR}/requirements.txt`]);
  }
  if (plan.installed['package.json'] !== undefined && plan.installed['package-lock.json'] !== undefined) {
    out.push([
      'npm',
      'ci',
      '--prefix',
      `${WARM_DIR}/node`,
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-update-notifier',
    ]);
  }
  return out;
}

/** The files the build copies in (relative to /): the installed manifests, at their build paths. */
export function buildFiles(installed: Readonly<Record<string, string>>): Record<string, string> {
  const files: Record<string, string> = {};
  if (installed['requirements.txt'] !== undefined)
    files['opt/cc-warm/requirements.txt'] = installed['requirements.txt'];
  if (installed['package.json'] !== undefined && installed['package-lock.json'] !== undefined) {
    files['opt/cc-warm/node/package.json'] = installed['package.json'];
    files['opt/cc-warm/node/package-lock.json'] = installed['package-lock.json'];
  }
  return files;
}

export function buildName(runnerId: string, projectId: string): string {
  return `${BUILD_PREFIX}${runnerId}-${projectId}`;
}

export function warmRepo(runnerId: string, projectId: string): string {
  return `cc-warm-${runnerId}-${projectId}`.toLowerCase();
}

export function buildBody(plan: BuildPlan): unknown {
  const env = [...BASE_ENV, 'PIP_BREAK_SYSTEM_PACKAGES=1', ...Object.entries(plan.env).map(([k, v]) => `${k}=${v}`)];
  return {
    Image: plan.baseRef,
    Entrypoint: [],
    Cmd: [...KEEPALIVE],
    User: '0:0',
    WorkingDir: '/',
    Labels: { [LABELS.runner]: plan.runnerId, [LABELS.project]: plan.projectId, [ROLE_LABEL]: BUILD_ROLE },
    Env: env,
    NetworkDisabled: plan.network.kind === 'none',
    HostConfig: {
      Mounts: [],
      Tmpfs: { '/tmp': 'rw,nosuid,nodev,size=536870912' },
      ReadonlyRootfs: false,
      CapDrop: ['ALL'],
      CapAdd: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'SETUID', 'SETGID'],
      SecurityOpt: ['no-new-privileges'],
      Privileged: false,
      PidsLimit: plan.pids,
      Memory: plan.memoryBytes,
      MemorySwap: plan.memoryBytes,
      NetworkMode: plan.network.kind === 'none' ? 'none' : plan.network.name,
      Init: true,
      IpcMode: 'private',
      RestartPolicy: { Name: 'no' },
    },
  };
}

export interface BuildDeps {
  readonly engine: EngineClient;
  readonly images: ImageEngine;
  /** Builds the create body (a mutant replaces it). */
  readonly body?: (plan: BuildPlan) => unknown;
  readonly now?: () => number;
}

function tail(text: string): string {
  return text.trim().split('\n').slice(-6).join('\n').slice(-800);
}

/** Runs the plan and commits the image; the build container is always removed. */
export async function runBuild(deps: BuildDeps, plan: BuildPlan): Promise<BuildOutcome> {
  const now = deps.now ?? Date.now;
  const started = now();
  const commands = buildCommands(plan);
  const name = buildName(plan.runnerId, plan.projectId);
  const stale = await deps.engine.inspect(name);
  if (stale !== null) {
    const labels = stale.Config.Labels ?? {};
    if (labels[LABELS.runner] !== plan.runnerId || labels[ROLE_LABEL] !== BUILD_ROLE) {
      throw new BuildFailed('engine', 'A container with the warm build’s name exists and is not this runner’s.');
    }
    await deps.engine.remove(stale.Id);
  }
  const id = await deps.engine.create(name, (deps.body ?? buildBody)(plan));
  try {
    await deps.engine.start(id);
    const files = buildFiles(plan.installed);
    if (Object.keys(files).length > 0) {
      await deps.engine.exec(
        id,
        { argv: ['mkdir', '-p', `${WARM_DIR}/node`], cwd: '/', user: '0:0' },
        { signal: AbortSignal.timeout(30_000), maxOutputBytes: 4096 },
      );
      await deps.images.putArchive(id, '/', tarOf(files));
    }
    const proxy = plan.network.kind === 'egress' ? plan.network.env : [];
    for (const argv of commands) {
      let result: ExecResult;
      try {
        result = await deps.engine.exec(
          id,
          { argv, cwd: '/tmp', user: '0:0', env: [...proxy] },
          { signal: AbortSignal.timeout(plan.commandSeconds * 1000), maxOutputBytes: 256 * 1024 },
        );
      } catch (error) {
        throw new BuildFailed(
          'step_failed',
          `${argv.slice(0, 3).join(' ')}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (result.exitCode !== 0) {
        const why = tail(result.stderr === '' ? result.stdout : result.stderr);
        throw new BuildFailed(
          plan.network.kind === 'none' ? 'needs_network' : 'step_failed',
          `${argv.slice(0, 3).join(' ')} exited ${String(result.exitCode)}: ${why}`,
        );
      }
    }
    await deps.engine.stop(id, 5);
    const nodePath = plan.installed['package-lock.json'] !== undefined && plan.installed['package.json'] !== undefined;
    const imageId = await deps.images.commit(id, {
      repo: warmRepo(plan.runnerId, plan.projectId),
      tag: plan.key.slice(0, 16),
      labels: {
        [LABELS.runner]: plan.runnerId,
        [LABELS.project]: plan.projectId,
        [ROLE_LABEL]: WARM_ROLE,
        [WARM_LABELS.key]: plan.key,
        [WARM_LABELS.setup]: JSON.stringify(plan.setup),
        [WARM_LABELS.base]: plan.baseRef,
        [WARM_LABELS.builtAt]: new Date(now()).toISOString(),
      },
      env: [
        'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        ...Object.entries(plan.env).map(([k, v]) => `${k}=${v}`),
        ...(nodePath ? [`NODE_PATH=${NODE_MODULES}`] : []),
      ],
    });
    return { imageId, ms: now() - started, steps: commands.length };
  } finally {
    await deps.engine.remove(id).catch(() => undefined);
  }
}
