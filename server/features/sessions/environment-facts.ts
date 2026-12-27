/**
 * The environment facts slot of the starting context: where this session's commands run and which machines the
 * person has paired, so a model never has to guess (or call a machine "apphost" because its own host never told
 * it its name). Only what the server can read: its hostname, its interfaces, whether it is in a container and with
 * which network, and the machines module's own records. No secrets. Anything unknown says "unknown".
 */
import { existsSync, readFileSync } from 'node:fs';
import { hostname, networkInterfaces, platform, release } from 'node:os';
import type { MachineView } from '../../../packages/agent-runtime/src/tools/machines/index.ts';
import { machineDisplayName } from '../../../packages/agent-runtime/src/tools/machines/index.ts';
import { operatingRulesText } from '../../../packages/agent-runtime/src/policy/operating-rules.ts';

export const osHostname = (): string => hostname();

/** This host's non-internal IPv4 addresses (the LAN ones). */
export function lanAddresses(
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): readonly string[] {
  const out: string[] = [];
  for (const entries of Object.values(interfaces))
    for (const entry of entries ?? []) if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address);
  return out;
}

export type NetworkMode = 'host' | 'bridge' | 'unknown';

export interface HostFacts {
  readonly hostname: string;
  readonly addresses: readonly string[];
  readonly os: string;
  readonly container: boolean | null;
  /** In a container: `host` when it shares the host's network (its interfaces are the host's), else `bridge`. */
  readonly network: NetworkMode;
  /** Which of COMMON_COMMANDS this host has (null: unknown). */
  readonly commands?: readonly string[] | null;
}

/** What `readHostFacts` reads (replaceable in tests). */
export interface HostProbe {
  readonly hostname: () => string;
  readonly interfaces: () => ReturnType<typeof networkInterfaces>;
  readonly os: () => string;
  readonly inContainer: () => boolean | null;
  /** Which of COMMON_COMMANDS are on this host's PATH (null: unknown). */
  readonly commands?: () => readonly string[] | null;
}

/**
 * The commands an agent most often assumes are there (2026-11-26: it planned `python3 -m http.server` and a `curl`
 * sweep on a host with neither, and found out mid-build). Looked up on PATH once, no process started.
 */
export const COMMON_COMMANDS = [
  'node',
  'npm',
  'npx',
  'pnpm',
  'python3',
  'pip3',
  'curl',
  'wget',
  'git',
  'docker',
  'make',
  'gcc',
  'bash',
] as const;

function onPath(names: readonly string[]): readonly string[] | null {
  const dirs = (process.env['PATH'] ?? '').split(':').filter((dir) => dir !== '');
  if (dirs.length === 0) return null;
  return names.filter((name) => dirs.some((dir) => existsSync(`${dir}/${name}`)));
}

const realProbe: HostProbe = {
  hostname,
  commands: () => onPath(COMMON_COMMANDS),
  interfaces: networkInterfaces,
  os: () => `${platform()} ${release()}`,
  inContainer: () => {
    if (existsSync('/.dockerenv') || existsSync('/run/.containerenv')) return true;
    try {
      return /docker|containerd|kubepods|libpod/.test(readFileSync('/proc/1/cgroup', 'utf8'));
    } catch {
      return platform() === 'linux' ? false : null;
    }
  },
};

/**
 * Host networking is told by its interfaces: a bridged container has one private address on `eth0` (a docker
 * bridge range) and a hostname that is the container id; a host-networked one sees the host's real interfaces
 * (a wireless, several, or a name that is not a 12-hex container id).
 */
export function networkModeOf(
  container: boolean | null,
  host: string,
  interfaces: ReturnType<typeof networkInterfaces>,
): NetworkMode {
  if (container !== true) return 'unknown';
  const names = Object.keys(interfaces).filter((name) => (interfaces[name] ?? []).some((entry) => !entry.internal));
  if (/^[0-9a-f]{12}$/.test(host)) return 'bridge';
  if (names.some((name) => /^(docker|br-|veth)/.test(name))) return 'host';
  return names.length === 1 && names[0] === 'eth0' ? 'bridge' : 'host';
}

export function readHostFacts(probe: HostProbe = realProbe): HostFacts {
  const container = probe.inContainer();
  const host = probe.hostname();
  const interfaces = probe.interfaces();
  return {
    hostname: host,
    addresses: lanAddresses(interfaces),
    os: probe.os(),
    container,
    network: networkModeOf(container, host, interfaces),
    commands: probe.commands?.() ?? null,
  };
}

/** Names a machine gives itself that say nothing about which box it is. */
const LOOPBACK_NAMES = /^(localhost(\.localdomain)?|127\.0\.0\.1|::1)$/i;

const via = (machine: MachineView): string =>
  machine.reachedBy === 'autohub' ? 'through AutoHUB' : machine.reachedBy === 'ssh' ? 'over SSH' : 'its own connection';

/** The facts block's text. `machines`: the ones the person may use (null: the machines module is not running). */
export function environmentFactsText(host: HostFacts, machines: readonly MachineView[] | null): string {
  const where =
    host.container === true
      ? `in a container (${host.network === 'unknown' ? 'network mode unknown' : `${host.network} networking`})`
      : host.container === false
        ? 'directly on the host (no container)'
        : 'container status unknown';
  const lines = [
    `Commands you run here (run_command) run on this host: ${host.hostname}, IPv4 ${host.addresses.join(', ') || 'unknown'}, ${host.os}, ${where}. This is the same machine as the Cuck Code server.`,
  ];
  if (host.container === true && host.network === 'host')
    lines.push(
      "The container shares the host network, so this host's firewall (not a sandbox) decides what can reach a port you open here: " +
        'expect a port you open to be blocked from other machines (2026-11-26: a site served on 8137 timed out from ' +
        'every other box). To show the person a page, publish it (publish_build) or open a preview; check a port from ' +
        'a second machine before telling anyone to open it.',
    );
  if (host.commands !== undefined && host.commands !== null) {
    const missing = COMMON_COMMANDS.filter((name) => !host.commands?.includes(name));
    lines.push(
      `On this host: ${host.commands.join(', ') || 'none of the usual commands'}.${missing.length === 0 ? '' : ` NOT installed here: ${missing.join(', ')} (do not plan on them; use what is installed, e.g. node for a static server or for HTTP checks).`}`,
    );
  }
  if (machines === null) lines.push('Paired machines: unknown.');
  else if (machines.length === 0) lines.push('Paired machines: none you may use.');
  else {
    lines.push('Paired machines you may use (run_on_machine; name them as shown, never as another machine):');
    for (const machine of machines) {
      const ips =
        machine.addresses === undefined || machine.addresses.length === 0
          ? 'IPs unknown'
          : machine.addresses.join(', ');
      const reports = machine.hostname === undefined ? 'hostname unknown' : `hostname ${machine.hostname}`;
      lines.push(
        `- ${machineDisplayName(machine)} [${machine.machineId}]: ${reports}, ${ips}, ${machine.os}, reached ${via(machine)}, ${machine.connected ? 'online' : 'offline'}`,
      );
    }
    if (machines.some((machine) => LOOPBACK_NAMES.test(machine.name.trim())))
      lines.push(
        'A paired machine that calls itself "localhost" is a DIFFERENT box from this host: "localhost" is only its own name for itself. Reach it with run_on_machine, never with run_command.',
      );
  }
  lines.push(
    'A background process you start with run_command ends when this host restarts or the engine restarts. For anything that must keep running, use a service on a machine the person controls (or the previews tool where it fits). A tool answer of declined_by_person, refused_by_rule or awaiting_approval means a person or a rule decided, not that the shell hung.',
  );
  lines.push(
    "Where things are: the server logs to stdout (in a container, `docker compose logs`), or to `logs/engine.log` in the app folder when the local engine runs. Scratch you keep between commands goes under the project's `.cuckcode/scratch/`: /tmp is private to each command's sandbox and may be gone by the next call.",
  );
  // The operating rules (HW.13) ride this block: in the system prompt of every call, beside the machines they are about.
  lines.push(operatingRulesText());
  return lines.join('\n');
}
