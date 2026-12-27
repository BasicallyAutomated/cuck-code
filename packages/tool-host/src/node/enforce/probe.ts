/**
 * How firmly this machine can hold a job to its request (protocol 1.2 `EnforcementReport`; DESIGN.md § Resource
 * reservations › Enforcement; ledger A3.9). Probed once at start, reported in `hello` and every `sys.stats`:
 *
 *   memory/cpu/pids  `hard` when cgroup v2 is mounted, `systemd-run` exists (and, not as root, can reach the user's
 *                    manager over its bus) and the user's systemd DELEGATES that
 *                    controller (user@<uid>.service's cgroup.controllers): each job then runs in its own transient
 *                    scope with MemoryMax, MemorySwapMax=0, CPUQuota, TasksMax (./scope.ts). On the build host the user
 *                    manager delegates `memory pids` only, so cpu is NOT hard there.
 *                    `weak` for memory when only `prlimit` is there (RLIMIT_DATA: per process, best effort); cpu
 *                    and pids have no weak form (`none`). RLIMIT_NPROC is not one: it counts every process of the
 *                    job's USER, so a job capped at 200 on a desktop already running 300 cannot fork at all.
 *   gpu              `weak` when `nvidia-smi` answers (admission only: VRAM cannot be capped per process), else
 *                    `none` (no GPU: every GPU request is refused).
 *
 * Windows and macOS on the Node host: `none` everywhere — the Windows Job Object lives in the Rust host
 * (src-tauri/tool-host/src/enforce), and macOS has no per-job memory cap.
 */
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import type { EnforcementLevel, EnforcementReport } from '../../protocol/tools.ts';

export type Controller = 'memory' | 'cpu' | 'pids';

export interface EnforcementFacts {
  readonly platform: NodeJS.Platform;
  /** Running as root: scopes go to the system manager (`systemd-run --scope`), not the user's. */
  readonly root: boolean;
  readonly cgroupV2: boolean;
  /** The controllers the user's systemd may hand to a transient scope. */
  readonly delegated: ReadonlySet<Controller>;
  /**
   * `systemd-run` is on PATH and, not as root, the user's bus answers (DBUS_SESSION_BUS_ADDRESS, or
   * $XDG_RUNTIME_DIR/bus): a user manager's cgroup can exist while this process cannot reach it (a job runner's own
   * cgroup, no login session), and then every scoped command would fail with "Failed to connect to bus".
   */
  readonly systemdRun: boolean;
  readonly prlimit: boolean;
  readonly nvidiaSmi: boolean;
}

/** The report a set of facts amounts to (pure: the unit tests feed it the machines we know). */
export function enforcementFrom(facts: EnforcementFacts): EnforcementReport {
  const gpu: EnforcementLevel = facts.nvidiaSmi ? 'weak' : 'none';
  if (facts.platform !== 'linux') return { memory: 'none', cpu: 'none', pids: 'none', gpu };
  const scoped = facts.cgroupV2 && facts.systemdRun;
  const level = (controller: Controller, weak: boolean): EnforcementLevel =>
    scoped && facts.delegated.has(controller) ? 'hard' : weak && facts.prlimit ? 'weak' : 'none';
  return { memory: level('memory', true), cpu: level('cpu', false), pids: level('pids', false), gpu };
}

/** The controllers listed in a `cgroup.controllers` file. */
export function parseControllers(text: string): ReadonlySet<Controller> {
  const known: readonly Controller[] = ['memory', 'cpu', 'pids'];
  const listed = new Set(text.trim().split(/\s+/));
  return new Set(known.filter((controller) => listed.has(controller)));
}

async function onPath(binary: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  for (const dir of (env['PATH'] ?? '').split(path.delimiter)) {
    if (dir === '') continue;
    try {
      await access(path.join(dir, binary), constants.X_OK);
      return true;
    } catch {
      // Not in this folder.
    }
  }
  return false;
}

/** Whether `systemd-run --user` can reach the user's manager: sd-bus dials DBUS_SESSION_BUS_ADDRESS, else $XDG_RUNTIME_DIR/bus. */
async function userBus(env: NodeJS.ProcessEnv): Promise<boolean> {
  if ((env['DBUS_SESSION_BUS_ADDRESS'] ?? '') !== '') return true;
  const runtime = env['XDG_RUNTIME_DIR'] ?? '';
  if (runtime === '') return false;
  try {
    await access(path.join(runtime, 'bus'));
    return true;
  } catch {
    return false;
  }
}

async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/** Reads this machine's facts. Never throws: what cannot be read counts as absent (the weaker answer). */
export async function probeFacts(
  options: { readonly cgroupRoot?: string; readonly uid?: number; readonly env?: NodeJS.ProcessEnv } = {},
): Promise<EnforcementFacts> {
  const env = options.env ?? process.env;
  const platform = process.platform;
  const nvidiaSmi = await onPath(platform === 'win32' ? 'nvidia-smi.exe' : 'nvidia-smi', env);
  if (platform !== 'linux') {
    return {
      platform,
      root: false,
      cgroupV2: false,
      delegated: new Set(),
      systemdRun: false,
      prlimit: false,
      nvidiaSmi,
    };
  }
  const root = options.cgroupRoot ?? '/sys/fs/cgroup';
  const uid = options.uid ?? process.getuid?.() ?? 0;
  const cgroupV2 = (await readText(path.join(root, 'cgroup.controllers'))) !== null;
  const userManager =
    uid === 0
      ? await readText(path.join(root, 'cgroup.controllers'))
      : await readText(
          path.join(
            root,
            'user.slice',
            `user-${String(uid)}.slice`,
            `user@${String(uid)}.service`,
            'cgroup.controllers',
          ),
        );
  return {
    platform,
    root: uid === 0,
    cgroupV2,
    delegated: userManager === null ? new Set() : parseControllers(userManager),
    systemdRun: (await onPath('systemd-run', env)) && (uid === 0 || (await userBus(env))),
    prlimit: await onPath('prlimit', env),
    nvidiaSmi,
  };
}
