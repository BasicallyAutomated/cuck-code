/**
 * The ONE container create body the runner ever sends (A0.2 § Design for the runner, item 3). Every field is
 * decided here from the runner's own profile and the folder it resolved itself; nothing in it comes from a request.
 * Measured on the build host (A0.1 § 1): capability sets empty, NoNewPrivs 1, seccomp in filter mode, read-only root, pids
 * cap holding, only `lo` under NetworkMode none, no socket, no write outside the one mount.
 *
 * Two traps are designed out, and the sandbox verify checks both on a real engine:
 *  - `HostConfig.Binds` (the `-v` path) is never set: it creates a missing source as a root-owned folder. The one
 *    bind goes through `HostConfig.Mounts`, which refuses a missing source.
 *  - No SELinux relabel option is ever set (`:z` relabels the host's files for every container; `:Z` is only ever
 *    acceptable on a private copy, and the Docker Mounts API has no relabel option at all).
 */
import type { Profile } from './config.ts';
import { deviceRequests } from './gpu.ts';

/** Label keys: every container the runner makes carries them; every action it takes checks `runner` first. */
export const LABELS = {
  runner: 'cc.runner',
  scope: 'cc.scope',
  owner: 'cc.owner',
  project: 'cc.project',
  lease: 'cc.lease',
  profile: 'cc.profile',
  /** `none`, `egress` (A4b.3) or `run` (A4.2): fixed at create, so a change of mode is a new sandbox. */
  network: 'cc.network',
  /** The multi-machine run a `run`-network sandbox belongs to (A4.2). */
  run: 'cc.run',
  memory: 'cc.request.memory',
  cpus: 'cc.request.cpus',
} as const;

/** Every sandbox's name starts with this (the guard checks the label AND the prefix). */
export const NAME_PREFIX = 'cc-sbx-';
/** Where the project folder appears inside the sandbox. */
export const WORK_DIR = '/work';

export interface TemplateInput {
  readonly name: string;
  readonly imageRef: string;
  readonly profile: Profile;
  readonly profileName: string;
  /** The runner-resolved project folder (./paths.ts). */
  readonly projectDir: string;
  readonly uid: number;
  readonly gid: number;
  readonly labels: Readonly<Record<string, string>>;
  /** False when the engine cannot enforce a CPU cap (rootless Podman with only `memory pids` delegated). */
  readonly cpuCap: boolean;
  /** `runsc` when the engine lists gVisor (./capabilities.ts), else null (the engine's default runtime). */
  readonly runtime: 'runsc' | null;
  /**
   * `none` (the default: `lo` only), or egress mode (A4b.3): the sandbox's own internal, isolated network, whose
   * only other member is the relay to the runner's egress proxy, plus the proxy variables (./egress/relay.ts).
   * Or a run network (A4.2, ./run-network/manager.ts): the run's own internal, isolated network, joined under the
   * role's name as its DNS alias.
   */
  readonly network:
    | 'none'
    | { readonly kind: 'egress'; readonly name: string; readonly env: readonly string[] }
    | { readonly kind: 'run'; readonly name: string; readonly alias: string };
  /** GPUs admitted for this sandbox (./gpu.ts `admitGpu`: uuids), passed as `--gpus device=…`. Default none. */
  readonly gpuDevices?: readonly string[];
}

/** A shell loop that keeps the sandbox alive and exits at once on `docker stop` (SIGTERM). */
export const KEEPALIVE = ['/bin/sh', '-c', "trap 'exit 0' TERM INT; while :; do sleep 3600 & wait $!; done"] as const;

export interface CreateBody {
  readonly Image: string;
  readonly Cmd: readonly string[];
  readonly User: string;
  readonly WorkingDir: string;
  readonly Labels: Readonly<Record<string, string>>;
  readonly Env: readonly string[];
  readonly NetworkDisabled: boolean;
  readonly HostConfig: {
    readonly Mounts: readonly {
      readonly Type: 'bind';
      readonly Source: string;
      readonly Target: string;
      readonly ReadOnly: false;
      readonly BindOptions: { readonly Propagation: 'rprivate'; readonly NonRecursive: true };
    }[];
    readonly Tmpfs: Readonly<Record<string, string>>;
    readonly ReadonlyRootfs: true;
    readonly CapDrop: readonly ['ALL'];
    readonly CapAdd: readonly [];
    readonly SecurityOpt: readonly ['no-new-privileges'];
    readonly Privileged: false;
    readonly PidsLimit: number;
    readonly Memory: number;
    readonly MemorySwap: number;
    readonly NanoCpus?: number;
    readonly Runtime?: 'runsc';
    readonly DeviceRequests?: ReturnType<typeof deviceRequests>;
    readonly NetworkMode: string;
    readonly Init: true;
    readonly IpcMode: 'private';
    readonly RestartPolicy: { readonly Name: 'no' };
  };
  /** A run network's alias for the role (A4.2); absent otherwise. */
  readonly NetworkingConfig?: {
    readonly EndpointsConfig: Readonly<Record<string, { readonly Aliases: readonly string[] }>>;
  };
}

export function buildCreateBody(input: TemplateInput): CreateBody {
  const { profile, network } = input;
  return {
    Image: input.imageRef,
    Cmd: [...KEEPALIVE],
    User: `${String(input.uid)}:${String(input.gid)}`,
    WorkingDir: WORK_DIR,
    Labels: { ...input.labels },
    Env: [
      'HOME=/tmp',
      'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      ...(network === 'none' || network.kind === 'run' ? [] : network.env),
    ],
    NetworkDisabled: network === 'none',
    HostConfig: {
      Mounts: [
        {
          Type: 'bind',
          Source: input.projectDir,
          Target: WORK_DIR,
          ReadOnly: false,
          // Nothing mounted under the project folder on the host follows it in (a mount there is never the project's).
          BindOptions: { Propagation: 'rprivate', NonRecursive: true },
        },
      ],
      Tmpfs: { '/tmp': `rw,noexec,nosuid,nodev,size=${String(profile.tmpBytes)}` },
      ReadonlyRootfs: true,
      CapDrop: ['ALL'],
      CapAdd: [],
      SecurityOpt: ['no-new-privileges'],
      Privileged: false,
      PidsLimit: profile.pids,
      // Equal: no swap (memory.swap.max = 0, measured).
      Memory: profile.memoryBytes,
      MemorySwap: profile.memoryBytes,
      ...(input.cpuCap ? { NanoCpus: Math.round(profile.cpus * 1e9) } : {}),
      ...(input.runtime === null ? {} : { Runtime: input.runtime }),
      ...((input.gpuDevices ?? []).length === 0 ? {} : { DeviceRequests: deviceRequests(input.gpuDevices ?? []) }),
      NetworkMode: network === 'none' ? 'none' : network.name,
      Init: true,
      IpcMode: 'private',
      RestartPolicy: { Name: 'no' },
    },
    ...(network !== 'none' && network.kind === 'run'
      ? { NetworkingConfig: { EndpointsConfig: { [network.name]: { Aliases: [network.alias] } } } }
      : {}),
  };
}
