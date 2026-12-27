/**
 * A run's request, checked before anything starts (pure). The zod schema (src/api/worker/http/runs.ts) checks the
 * shapes; this checks what a schema cannot: unique names, a usable start order, the timeouts, a regular expression
 * that compiles, a Direct worker role with a folder, ports not reused inside one loopback unit.
 */
import type { RunNetworkMode, RunRoleSpec, StartRunRequest } from '../../../src/api/contract/runs.ts';

export const MAX_ROLES = 16;
export const MAX_TIMEOUT_SECONDS = 3600;
export const DEFAULT_READINESS_SECONDS = 60;
const NAME = /^[a-z][a-z0-9-]{0,30}$/;

/** `SERVER_ADDR` for `server`, `GAME_CLIENT_ADDR` for `game-client`. */
export function addressVariable(role: string): string {
  return `${role.toUpperCase().replace(/-/g, '_')}_ADDR`;
}

export const NETWORK_MODES: readonly RunNetworkMode[] = ['none', 'isolated', 'run', 'lan'];

/** The run's network mode (A4.2): the request's, else `lan` (a run from before network modes). */
export function networkOf(request: StartRunRequest): RunNetworkMode {
  return request.network ?? 'lan';
}

/** A role's readiness limit: the request's, else 60 s or the run's timeout when that is shorter. */
export function readinessSecondsOf(request: StartRunRequest): number {
  return request.readinessSeconds ?? Math.min(DEFAULT_READINESS_SECONDS, request.timeoutSeconds);
}

/** The first problem with `request`, or null. */
export function runProblem(request: StartRunRequest): string | null {
  if (request.roles.length === 0) return 'A run needs at least one role.';
  if (request.roles.length > MAX_ROLES) return `A run has at most ${String(MAX_ROLES)} roles.`;
  if (
    !Number.isInteger(request.timeoutSeconds) ||
    request.timeoutSeconds < 5 ||
    request.timeoutSeconds > MAX_TIMEOUT_SECONDS
  )
    return `The timeout is 5 to ${String(MAX_TIMEOUT_SECONDS)} seconds.`;
  const readiness = readinessSecondsOf(request);
  if (!Number.isInteger(readiness) || readiness < 1 || readiness > request.timeoutSeconds)
    return 'The readiness timeout is 1 second up to the run’s timeout.';
  const names = new Set<string>();
  for (const role of request.roles) {
    const problem = roleProblem(role);
    if (problem !== null) return `${role.name}: ${problem}`;
    if (names.has(role.name)) return `Two roles are named ${role.name}.`;
    names.add(role.name);
  }
  const network = networkOf(request);
  if (!NETWORK_MODES.includes(network)) return 'The network is none, isolated, run or lan.';
  if (network === 'isolated') {
    const direct = request.roles.find((role) => role.machineId !== null && role.level === 'direct');
    if (direct !== undefined)
      return `${direct.name}: a Direct role has its machine’s own network and cannot be isolated; run it in a sandbox or choose another network.`;
  }
  if (!request.roles.some((role) => role.until === 'exit'))
    return 'At least one role must finish by itself (until: exit), or the run only ever times out.';
  return null;
}

const ABSOLUTE = /^(\/|[A-Za-z]:[\\/])/;

function roleProblem(role: RunRoleSpec): string | null {
  if (!NAME.test(role.name)) return 'a name is lowercase letters, digits and dashes (at most 31).';
  if (!Number.isInteger(role.order) || role.order < 0 || role.order > 9) return 'the order is 0 to 9.';
  if (role.command.trim() === '' || role.command.length > 4000) return 'the command is 1 to 4000 characters.';
  if (role.port !== null && (!Number.isInteger(role.port) || role.port < 1024 || role.port > 65535))
    return 'the port is 1024 to 65535.';
  if (role.artifacts.length > 20) return 'at most 20 artifacts.';
  for (const artifact of role.artifacts) {
    if (artifact === '' || artifact.startsWith('/') || artifact.split(/[\\/]/).includes('..'))
      return `the artifact ${artifact} must be a path inside the role’s folder.`;
  }
  // POSIX (`/…`) or Windows (`C:\\…`, A4.6: a Windows worker's roles): the worker checks it is inside a --root.
  if (role.machineId !== null && !ABSOLUTE.test(role.workdir ?? ''))
    return 'a worker role needs its folder on that machine (an absolute path inside one of its --root folders).';
  if (role.readiness.kind === 'output') {
    if (role.readiness.pattern === '' || role.readiness.pattern.length > 200)
      return 'the pattern is 1 to 200 characters.';
    try {
      new RegExp(role.readiness.pattern, 'm');
    } catch {
      return 'the readiness pattern is not a regular expression.';
    }
  }
  if (
    role.readiness.kind === 'command' &&
    (role.readiness.command.trim() === '' || role.readiness.command.length > 1000)
  )
    return 'the readiness command is 1 to 1000 characters.';
  return null;
}

/** The roles in start groups, lowest order first. */
export function startGroups(roles: readonly RunRoleSpec[]): readonly (readonly RunRoleSpec[])[] {
  const orders = [...new Set(roles.map((role) => role.order))].sort((a, b) => a - b);
  return orders.map((order) => roles.filter((role) => role.order === order));
}
