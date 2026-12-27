/**
 * The runner's closed vocabulary (A0.2 § Design for the runner, item 2). The hub sends an operation and ids; it
 * never sends an image, a mount path, a capability, a device, a network mode or a security option, because there is
 * no field to put one in. Parsing refuses unknown operations and unknown fields.
 *
 *   info                                  the runner's engine, mode (rootful/rootless), runtime, caps it can enforce
 *   hostStats                             the host's memory and pressure (the hub's admission check)
 *   ensureSandbox { project, profile, lease, egress? }   one sandbox per project: created from the fixed template, or
 *                                         started; with `egress` (a host allow/block list, ./egress/policy.ts) it gets
 *                                         the runner's egress mode instead of NetworkMode none: the hub never names a
 *                                         network, only which hosts this project may reach through the proxy
 *   egressPolicy { sandboxId, egress }    a running egress sandbox's new policy (a live install opening a registry)
 *   install { sandboxId, step }           a package install ({ manager, packages }, never a command) in a running egress
 *                                         sandbox through its proxy, remembered into the project's warm image (A2.8)
 *   warmStatus { projectId, wait? }       the project's warm image state (A3.18)
 *   ensureSandbox { …, run? }             with `run` { runId, alias } it joins that run's own internal network under
 *                                         the role's name (A4.2, ./run-network/manager.ts); never with `egress`
 *   runPeer { runId, alias, port, target }  a role on another machine as `alias:port` on the run network, piped to
 *                                         `target` only (a private IPv4 address that is not this machine's own)
 *   runClose { runId }                    the run's sandboxes, peer relays and network on this runner: removed
 *   exec { sandboxId, argv, cwd?, timeoutSeconds?, env? }   run a command inside it (cwd under /work); `env` adds
 *                                         variables to the exec's own environment, so a value (a project secret,
 *                                         A3.14) never rides in the argv the engine reports in its events
 *   stop { sandboxId } / remove { sandboxId }        only containers this runner labelled
 *   stats { sandboxId }                   memory and pressure of one sandbox
 *   list                                  this runner's sandboxes (never anyone else's containers)
 *   ptyOpen { sandboxId, cols, rows, cwd? }        an interactive shell on a terminal inside it (the code module's
 *                                                  terminals, A1.13); its output and exit come back as stream frames
 *   ptyInput { ptyId, data } / ptyResize { ptyId, cols, rows } / ptyClose { ptyId }   only terminals this runner opened
 *   portOpen { sandboxId, port }          a forward to a port on the sandbox's own loopback (previews, A2c.1/A2c.4;
 *                                         ./preview/forward.ts); its bytes come back as `port.data` stream frames
 *   portWrite { connId, data } / portEnd { connId } / portClose { connId }   only forwards this runner opened
 */
import { parsePolicy, type EgressPolicy } from './egress/policy.ts';
import { parseSetupStep, type SetupStep } from './warm/setup.ts';
import { MAX_PORT, MIN_PORT } from './preview/bridge.ts';
import { MAX_PORT_WRITE } from './preview/forward.ts';
import { CONTAINER_ID, exactObject, int, oneOf, RequestError, str, UUID } from './strict.ts';

export const SCOPES = ['server', 'org', 'personal'] as const;
export type ProjectScope = (typeof SCOPES)[number];

/** Which project a sandbox is for. The runner turns it into ONE folder under its root (./paths.ts). */
export interface ProjectRef {
  readonly scope: ProjectScope;
  /** The organisation (org), the person (personal), or the all-zero UUID for server-wide projects. */
  readonly ownerId: string;
  readonly projectId: string;
}

/** A sandbox's place on a run network (A4.2): the run, and the role's name as its alias there. */
export interface RunNetworkRef {
  readonly runId: string;
  readonly alias: string;
}

export type RunnerRequest =
  | { readonly op: 'info' }
  | { readonly op: 'hostStats' }
  | { readonly op: 'list' }
  | {
      readonly op: 'ensureSandbox';
      readonly project: ProjectRef;
      readonly profile: string;
      readonly lease: string;
      /** Absent: NetworkMode none. Present: egress mode with this policy (A4b.3). */
      readonly egress?: EgressPolicy;
      /** A multi-machine run's network (A4.2): the sandbox joins it under `alias`. Never with `egress`. */
      readonly run?: RunNetworkRef;
    }
  | { readonly op: 'egressPolicy'; readonly sandboxId: string; readonly egress: EgressPolicy }
  /** A2.8: a package install in a running egress sandbox, remembered into the project's warm image. */
  | { readonly op: 'install'; readonly sandboxId: string; readonly step: SetupStep }
  /** A3.18: the project's warm state (`wait`: once a build in flight ends). */
  | { readonly op: 'warmStatus'; readonly projectId: string; readonly wait: boolean }
  /** A role on another machine, reachable on the run's network as `alias:port` and piped to `target` only (A4.2). */
  | {
      readonly op: 'runPeer';
      readonly runId: string;
      readonly alias: string;
      readonly port: number;
      readonly target: { readonly host: string; readonly port: number };
    }
  /** The run's sandboxes on this runner, its peer relays and its network: all removed (A4.2). */
  | { readonly op: 'runClose'; readonly runId: string }
  | {
      readonly op: 'exec';
      readonly sandboxId: string;
      readonly argv: readonly string[];
      readonly cwd: string;
      readonly timeoutSeconds: number | null;
      /** `NAME=value` pairs for the exec's environment (absent: none). */
      readonly env?: readonly string[];
    }
  | { readonly op: 'stop'; readonly sandboxId: string }
  /** The pressure ladder: freeze a sandbox (docker pause: the cgroup freezer) and let it go again. */
  | { readonly op: 'pause'; readonly sandboxId: string }
  | { readonly op: 'unpause'; readonly sandboxId: string }
  | { readonly op: 'remove'; readonly sandboxId: string }
  | { readonly op: 'stats'; readonly sandboxId: string }
  | {
      readonly op: 'ptyOpen';
      readonly sandboxId: string;
      readonly cwd: string;
      readonly cols: number;
      readonly rows: number;
    }
  | { readonly op: 'ptyInput'; readonly ptyId: string; readonly data: string }
  | { readonly op: 'ptyResize'; readonly ptyId: string; readonly cols: number; readonly rows: number }
  | { readonly op: 'ptyClose'; readonly ptyId: string }
  | { readonly op: 'portOpen'; readonly sandboxId: string; readonly port: number }
  | { readonly op: 'portWrite'; readonly connId: string; readonly data: Buffer }
  | { readonly op: 'portEnd'; readonly connId: string }
  | { readonly op: 'portClose'; readonly connId: string };

export const OPS = [
  'info',
  'hostStats',
  'list',
  'ensureSandbox',
  'egressPolicy',
  'install',
  'warmStatus',
  'runPeer',
  'runClose',
  'exec',
  'stop',
  'pause',
  'unpause',
  'remove',
  'stats',
  'ptyOpen',
  'ptyInput',
  'ptyResize',
  'ptyClose',
  'portOpen',
  'portWrite',
  'portEnd',
  'portClose',
] as const;

/** One terminal input frame at most (a paste larger than this is sent as several). */
export const MAX_PTY_INPUT = 64 * 1024;
const PTY_INPUT = /^[^\0]*$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MAX_PORT_DATA_CHARS = Math.ceil(MAX_PORT_WRITE / 3) * 4;

const PROFILE = /^[a-z][a-z0-9-]{0,31}$/;
/** A run role's name, as its alias on the run network. */
const ROLE_ALIAS = /^[a-z][a-z0-9-]{0,30}$/;
const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;

function runRef(value: unknown): RunNetworkRef {
  const record = exactObject(value, 'run', ['runId', 'alias']);
  return {
    runId: str(record['runId'], 'run.runId', UUID, 36),
    alias: str(record['alias'], 'run.alias', ROLE_ALIAS, 31),
  };
}
const ARG = /^[^\0]*$/;
/** An absolute path inside the sandbox's /work, without `..` segments (the shell never sees it: argv only). */
const WORK_PATH = /^\/work(\/(?!\.\.?(\/|$))[^/\0]+)*\/?$/;
export const MAX_ARGV = 256;
/** At most this many variables in an exec's `env`, each value at most MAX_ENV_VALUE characters. */
export const MAX_EXEC_ENV = 64;
export const MAX_ENV_VALUE = 32 * 1024;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const ENV_VALUE = /^[^\0]*$/;

/** An exec's `env`: an object of names to string values, as `NAME=value` pairs (absent: none). */
function execEnv(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RequestError('invalid', 'env: expected an object of names to strings');
  }
  const entries = Object.entries(value as Readonly<Record<string, unknown>>);
  if (entries.length > MAX_EXEC_ENV)
    throw new RequestError('invalid', `env: at most ${String(MAX_EXEC_ENV)} variables`);
  return entries.map(([name, item]) => {
    if (!ENV_NAME.test(name)) throw new RequestError('invalid', 'env: a name is letters, digits and _');
    return `${name}=${str(item, `env.${name}`, ENV_VALUE, MAX_ENV_VALUE)}`;
  });
}
export const MAX_EXEC_TIMEOUT_SECONDS = 6 * 3600;

const sandboxId = (value: unknown): string => str(value, 'sandboxId', CONTAINER_ID, 64);

function project(value: unknown): ProjectRef {
  const record = exactObject(value, 'project', ['scope', 'ownerId', 'projectId']);
  const scope = oneOf(record['scope'], 'project.scope', SCOPES);
  const ownerId = str(
    record['ownerId'],
    'project.ownerId',
    scope === 'server' ? /^0{8}-0{4}-0{4}-0{4}-0{12}$/ : UUID,
    36,
  );
  return { scope, ownerId, projectId: str(record['projectId'], 'project.projectId', UUID, 36) };
}

/** Parses one request from the hub. Throws RequestError('invalid') for anything outside the vocabulary. */
export function parseRequest(value: unknown): RunnerRequest {
  const head = exactObject(value, 'request', ['op'], ['args']);
  const op = oneOf(head['op'], 'op', OPS);
  const args = head['args'] ?? {};
  switch (op) {
    case 'info':
    case 'hostStats':
    case 'list':
      exactObject(args, op, []);
      return { op };
    case 'ensureSandbox': {
      const record = exactObject(args, op, ['project', 'profile', 'lease'], ['egress', 'run']);
      if (record['egress'] !== undefined && record['run'] !== undefined)
        throw new RequestError('invalid', 'a sandbox is on a run network or in egress mode, not both');
      return {
        op,
        project: project(record['project']),
        profile: str(record['profile'], 'profile', PROFILE, 32),
        lease: str(record['lease'], 'lease', UUID, 36),
        ...(record['egress'] === undefined ? {} : { egress: parsePolicy(record['egress']) }),
        ...(record['run'] === undefined ? {} : { run: runRef(record['run']) }),
      };
    }
    case 'runPeer': {
      const record = exactObject(args, op, ['runId', 'alias', 'port', 'target']);
      const target = exactObject(record['target'], 'target', ['host', 'port']);
      return {
        op,
        runId: str(record['runId'], 'runId', UUID, 36),
        alias: str(record['alias'], 'alias', ROLE_ALIAS, 31),
        port: int(record['port'], 'port', 1024, 65535),
        target: {
          host: str(target['host'], 'target.host', IPV4, 15),
          port: int(target['port'], 'target.port', 1024, 65535),
        },
      };
    }
    case 'runClose': {
      const record = exactObject(args, op, ['runId']);
      return { op, runId: str(record['runId'], 'runId', UUID, 36) };
    }
    case 'egressPolicy': {
      const record = exactObject(args, op, ['sandboxId', 'egress']);
      return { op, sandboxId: sandboxId(record['sandboxId']), egress: parsePolicy(record['egress']) };
    }
    case 'install': {
      const record = exactObject(args, op, ['sandboxId', 'step']);
      return { op, sandboxId: sandboxId(record['sandboxId']), step: parseSetupStep(record['step'], 'step') };
    }
    case 'warmStatus': {
      const record = exactObject(args, op, ['projectId'], ['wait']);
      const wait = record['wait'];
      if (wait !== undefined && typeof wait !== 'boolean') throw new RequestError('invalid', 'wait: true or false');
      return { op, projectId: str(record['projectId'], 'projectId', UUID, 36), wait: wait === true };
    }
    case 'exec': {
      const record = exactObject(args, op, ['sandboxId', 'argv'], ['cwd', 'timeoutSeconds', 'env']);
      const argv = record['argv'];
      if (!Array.isArray(argv) || argv.length === 0 || argv.length > MAX_ARGV) {
        throw new RequestError('invalid', `argv: expected 1 to ${String(MAX_ARGV)} strings`);
      }
      return {
        op,
        sandboxId: sandboxId(record['sandboxId']),
        argv: argv.map((arg: unknown, index) => str(arg, `argv[${String(index)}]`, ARG, 64 * 1024)),
        cwd: record['cwd'] === undefined ? '/work' : str(record['cwd'], 'cwd', WORK_PATH, 4096),
        timeoutSeconds:
          record['timeoutSeconds'] === undefined
            ? null
            : int(record['timeoutSeconds'], 'timeoutSeconds', 1, MAX_EXEC_TIMEOUT_SECONDS),
        ...(record['env'] === undefined ? {} : { env: execEnv(record['env']) }),
      };
    }
    case 'stop':
    case 'pause':
    case 'unpause':
    case 'remove':
    case 'stats': {
      const record = exactObject(args, op, ['sandboxId']);
      return { op, sandboxId: sandboxId(record['sandboxId']) };
    }
    case 'ptyOpen': {
      const record = exactObject(args, op, ['sandboxId', 'cols', 'rows'], ['cwd']);
      return {
        op,
        sandboxId: sandboxId(record['sandboxId']),
        cwd: record['cwd'] === undefined ? '/work' : str(record['cwd'], 'cwd', WORK_PATH, 4096),
        cols: int(record['cols'], 'cols', 1, 1000),
        rows: int(record['rows'], 'rows', 1, 1000),
      };
    }
    case 'ptyInput': {
      const record = exactObject(args, op, ['ptyId', 'data']);
      return {
        op,
        ptyId: str(record['ptyId'], 'ptyId', UUID, 36),
        data: str(record['data'], 'data', PTY_INPUT, MAX_PTY_INPUT),
      };
    }
    case 'ptyResize': {
      const record = exactObject(args, op, ['ptyId', 'cols', 'rows']);
      return {
        op,
        ptyId: str(record['ptyId'], 'ptyId', UUID, 36),
        cols: int(record['cols'], 'cols', 1, 1000),
        rows: int(record['rows'], 'rows', 1, 1000),
      };
    }
    case 'ptyClose': {
      const record = exactObject(args, op, ['ptyId']);
      return { op, ptyId: str(record['ptyId'], 'ptyId', UUID, 36) };
    }
    case 'portOpen': {
      const record = exactObject(args, op, ['sandboxId', 'port']);
      return { op, sandboxId: sandboxId(record['sandboxId']), port: int(record['port'], 'port', MIN_PORT, MAX_PORT) };
    }
    case 'portWrite': {
      const record = exactObject(args, op, ['connId', 'data']);
      const data = str(record['data'], 'data', BASE64, MAX_PORT_DATA_CHARS);
      return { op, connId: str(record['connId'], 'connId', UUID, 36), data: Buffer.from(data, 'base64') };
    }
    case 'portEnd':
    case 'portClose': {
      const record = exactObject(args, op, ['connId']);
      return { op, connId: str(record['connId'], 'connId', UUID, 36) };
    }
  }
}
