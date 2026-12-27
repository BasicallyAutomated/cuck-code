/**
 * `start_test_run` and `get_test_run`'s host side (packages/agent-runtime/src/tools/runs), for the person a session
 * runs as. The runtime's gate already decided the call (in `auto` through the reviewer, in `ask` the person); here
 * the project's own rule (someone who may work in it) and the MACHINE LEVELS decide: every worker role needs its
 * level on its machine (../machines/rules.ts), checked before anything starts, so a role there is never left
 * without a lease halfway through a run. A session reads only its own runs.
 *
 * The server's session wiring passes `createRunsToolSet(runsToolAccess(services, principal))` in `extraToolSets`.
 */
import { effectiveLimitsOf } from '../sessions/limits.ts';
import type { RunListing, RunsAccess } from '@cuckcode/agent-runtime/tools';
import type { Run } from '../../../src/api/contract/runs.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { machinesOf } from '../machines/module.ts';
import { actorFor, type Actor } from '../machines/service.ts';
import { atLeast } from '../machines/rules.ts';
import { runsOf, serverAdminOf } from './module.ts';
import { localRunProblem } from './own-guard.ts';
import type { RunsService } from './service.ts';

const PREVIEW = 2 * 1024;
const OUTPUT = 1024;

export function runListing(run: Run, service: RunsService): RunListing {
  return {
    id: run.id,
    name: run.name,
    state: run.state,
    roles: run.roles.map((role) => ({
      name: role.name,
      placement: role.placement,
      machine: role.machineName,
      state: role.state,
      address: role.address,
      exitCode: role.exitCode,
      reason: role.reason,
      output: role.logTail.slice(-OUTPUT),
    })),
    edges: run.edges,
    network: run.network ?? 'lan',
    artifacts: run.artifacts.map((artifact) => {
      let preview: string | null = null;
      if (artifact.sizeBytes !== null) {
        try {
          preview = service.artifact(run.id, artifact.id).content.slice(0, PREVIEW);
        } catch {
          preview = null;
        }
      }
      return {
        role: artifact.role,
        path: artifact.path,
        sizeBytes: artifact.sizeBytes,
        reason: artifact.reason,
        preview,
      };
    }),
    events: run.events.slice(-20).map((event) => `${event.at} ${event.role ?? 'run'} ${event.kind}: ${event.text}`),
  };
}

/** The first worker role whose machine the person may not use at its level, as a sentence; null when all may run. */
async function withoutLease(
  services: AppServices,
  person: Actor,
  roles: readonly { readonly name: string; readonly machineId: string | null; readonly level: 'sandbox' | 'direct' }[],
): Promise<string | null> {
  const workers = roles.filter((role) => role.machineId !== null);
  if (workers.length === 0) return null;
  const machines = machinesOf(services);
  if (machines === undefined) return 'This server cannot reach paired machines.';
  for (const role of workers) {
    const resolution = await machines.levelOf(role.machineId ?? '', person).catch(() => null);
    if (resolution === null) return `${role.name}: no such machine.`;
    if (!atLeast(resolution.level, role.level))
      return `${role.name}: no lease — you may use that machine up to ${resolution.level} (${resolution.reason}), not ${role.level}.`;
  }
  return null;
}

/** The first role placed on a machine the person turned off for this session (../sessions/limits.ts), as a sentence. */
async function machineOffForSession(
  services: AppServices,
  tenant: { readonly userId: string; readonly orgId: string | null },
  sessionId: string,
  roles: readonly { readonly name: string; readonly machineId: string | null }[],
): Promise<string | null> {
  if (!roles.some((role) => role.machineId !== null)) return null;
  const off = await withTenant(services.db, tenant, async (db) => (await effectiveLimitsOf(db, sessionId)).machinesOff);
  const role = roles.find((entry) => entry.machineId !== null && off.has(entry.machineId));
  return role === undefined
    ? null
    : `${role.name}: that machine is turned off for this session (the person unticked it in the session's settings).`;
}

export function runsToolAccess(services: AppServices, principal: Principal): RunsAccess {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  return {
    async start(request) {
      try {
        const project = await withTenant(services.db, tenant, (db) =>
          openForCode(db, services, principal, request.projectId, 'work'),
        );
        const refused =
          (await machineOffForSession(services, tenant, request.sessionId, request.roles)) ??
          (await withoutLease(services, actorFor(principal), request.roles)) ??
          (await localRunProblem(services, request));
        if (refused !== null) return { ok: false, reason: refused };
        const service = await runsOf(services);
        const run = service.start({
          projectId: project.id,
          userId: principal.userId,
          serverAdmin: serverAdminOf(principal),
          sourceDir: project.dir,
          request: {
            name: request.name,
            roles: request.roles,
            timeoutSeconds: request.timeoutSeconds,
            ...(request.readinessSeconds === undefined ? {} : { readinessSeconds: request.readinessSeconds }),
            ...(request.network === undefined ? {} : { network: request.network }),
            sessionId: request.sessionId,
          },
        });
        return { ok: true, run: runListing(run, service) };
      } catch (error) {
        if (error instanceof HttpError) return { ok: false, reason: error.message };
        throw error;
      }
    },
    async get(sessionId, runId) {
      const service = await runsOf(services);
      const record = service.record(runId);
      if (record?.sessionId !== sessionId) return null;
      return runListing(service.view(runId), service);
    },
  };
}
