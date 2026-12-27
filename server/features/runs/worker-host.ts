/**
 * Roles on a PAIRED WORKER (ledger A3): each role is one LEASE, started as the person who started the run, at the
 * role's level. The machine rules decide (./../machines/rules.ts): below that level the lease is refused, so the run
 * is too, before any role starts. Its folder is `<workdir>/.runs/<runId>/<role>` (the workdir must be inside one of
 * the worker's `--root` folders: the worker checks); its request rides the lease (A3.9: Direct commands in a scope or
 * Job Object, a Sandbox in the runner's profile). Ending the lease ends the worker session, which stops every process
 * the role started (the kill switch's path), after the role's folder is removed.
 *
 * What a role's start hands its machine (its command and environment) is a row of the project's data trail
 * (./trail.ts, A4b.2), `sent` or `failed`.
 */
import { randomUUID } from 'node:crypto';
import type { WorkerJobLimits } from '../../../packages/tool-host/src/protocol/worker.ts';
import { MachineRefusal, type Actor, type MachinesService } from '../machines/service.ts';
import { toolRoleHost, type ToolCaller } from './tool-role-host.ts';
import { sentBytes, type RunSendTrail } from './trail.ts';
import { RoleLost, RoleRefusal, type RoleHost, type RoleHostProvider, type RoleOpen } from './types.ts';

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
/** How long a worker may stay disconnected before its roles are lost (a reconnect inside it carries on). */
export const LOST_AFTER_MS = 10_000;
const LOST_POLL_MS = 500;

/**
 * `work`, unless the machine stays disconnected for `lostAfterMs` while it waits: then RoleLost (A4.6). A worker link
 * holds a call while its machine is offline (it resumes on a reconnect), so without this a role on a machine that
 * never comes back would hang the run until its timeout instead of failing that role.
 */
export function unlessLost<T>(
  work: Promise<T>,
  connected: () => boolean,
  machineName: string,
  lostAfterMs: number = LOST_AFTER_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let away: number | null = null;
    const timer = setInterval(() => {
      if (connected()) {
        away = null;
        return;
      }
      away ??= Date.now();
      if (Date.now() - away >= lostAfterMs) {
        clearInterval(timer);
        reject(new RoleLost(`${machineName} lost its connection to the server.`));
      }
    }, LOST_POLL_MS);
    work.then(
      (value) => {
        clearInterval(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearInterval(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export interface WorkerHostOptions {
  readonly machines: MachinesService;
  /** What each role's lease may use. */
  readonly limits: WorkerJobLimits;
  /** Where a role's start is written to the data trail (A4b.2). */
  readonly trail: RunSendTrail;
}

export class WorkerRoleHosts implements RoleHostProvider {
  readonly #options: WorkerHostOptions;

  constructor(options: WorkerHostOptions) {
    this.#options = options;
  }

  async open(request: RoleOpen, signal: AbortSignal): Promise<RoleHost> {
    const { role } = request;
    if (role.machineId === null || role.workdir === null)
      throw new RoleRefusal('not_found', 'A worker role names its machine and folder.');
    const machines = this.#options.machines;
    const actor: Actor = { userId: request.userId, serverAdmin: request.serverAdmin };
    let machine;
    try {
      machine = await machines.machine(role.machineId);
    } catch {
      throw new RoleRefusal('not_found', 'No such machine.');
    }
    let lease;
    try {
      lease = await machines.startLease(actor, {
        machineId: role.machineId,
        level: role.level,
        purpose: `run ${request.runId} · ${role.name}`,
        root: role.workdir,
        mode: 'ask',
        request: this.#options.limits,
        // The run was decided (a person's start, or the agent's call through its gate and the reviewer); the
        // worker's own deny list and folder confinement still apply.
        onPermission: () => Promise.resolve('allow_once'),
      });
    } catch (error) {
      if (error instanceof MachineRefusal) throw new RoleRefusal(error.code, error.message);
      throw error;
    }
    const machineId = role.machineId;
    const call: ToolCaller = async (tool, input, callSignal) =>
      unlessLost(
        lease.call({ id: randomUUID(), tool, input }, { signal: callSignal }),
        () => machines.isConnected(machineId),
        machine.name,
      );
    const end = async () => {
      await machines.endLease(lease.lease.id, actor, 'done');
    };
    const cwd = `.runs/${request.runId}/${role.name}`;
    const posix = machine.os !== 'win32' && machine.os !== 'windows';
    try {
      const made = await call(
        'cmd.run',
        { command: posix ? `mkdir -p '${cwd}'` : `mkdir "${cwd.replace(/\//g, '\\')}"`, timeoutMs: 10_000 },
        signal,
      );
      if (!made.ok || made.output.exitCode !== 0)
        throw new RoleRefusal('unavailable', 'Could not make the role’s folder.');
    } catch (error) {
      await end().catch(() => undefined);
      throw error;
    }
    const lanHost = posix ? await lanAddress(call, signal) : null;
    const host = toolRoleHost({
      call,
      placement: role.level === 'direct' ? 'worker-direct' : 'worker-sandbox',
      machineId: role.machineId,
      machineName: machine.name,
      // A worker's Direct roles share its loopback; each Sandbox role is its own container.
      unit: role.level === 'direct' ? `machine:${role.machineId}` : `sandbox:${request.runId}:${role.name}`,
      lanHost: role.level === 'direct' ? lanHost : null,
      cwd,
      close: async () => {
        if (posix)
          await call(
            'cmd.run',
            { command: `rm -rf '${cwd}'; rmdir '.runs/${request.runId}' '.runs' 2>/dev/null; true`, timeoutMs: 30_000 },
            AbortSignal.timeout(35_000),
          ).catch(() => undefined);
        await end();
      },
    });
    const trail = this.#options.trail;
    return {
      ...host,
      // The role's command and environment leave for the machine here: one trail row, whichever way it goes.
      async spawn(command, env, spawnSignal) {
        const send = {
          runId: request.runId,
          projectId: request.projectId,
          userId: request.userId,
          sessionId: request.sessionId ?? null,
          role: role.name,
          machineName: machine.name,
          bytes: sentBytes(command, env),
        };
        try {
          const procId = await host.spawn(command, env, spawnSignal);
          await trail({ ...send, outcome: 'sent' });
          return procId;
        } catch (error) {
          await trail({ ...send, outcome: 'failed' });
          throw error;
        }
      },
    };
  }

  finish(): Promise<void> {
    return Promise.resolve();
  }
}

/** The worker's first IPv4 address on its LAN, as it reports it, or null. */
async function lanAddress(call: ToolCaller, signal: AbortSignal): Promise<string | null> {
  const result = await call('cmd.run', { command: 'hostname -I 2>/dev/null || true', timeoutMs: 5_000 }, signal);
  if (!result.ok) return null;
  const first = result.output.stdout
    .trim()
    .split(/\s+/)
    .find((word) => IPV4.test(word));
  return first ?? null;
}
