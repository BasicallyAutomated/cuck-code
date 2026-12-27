/**
 * The `ssh` folder's host side (packages/agent-runtime/src/tools/ssh): one person's view of a project's SSH targets,
 * their leases and their commands, over ./service.ts. The credential opener is built here: a project secret by NAME,
 * opened through A3.14's resolver for this person at the moment the command goes to the worker, never before. The
 * server's session wiring passes `createSshToolSet(sshToolAccess(services, principal, sshTargetsOf(services)))` in `extraToolSets`.
 */
import type { SshAccess, SshAnswer, SshTargetView } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { machinesOf } from '../machines/module.ts';
import { actorFor, type Actor } from '../machines/service.ts';
import { secretEnvFor } from '../project-secrets/resolver.ts';
import type { CredentialOpener, SshTargetsService } from './service.ts';
import { SshRefusal } from './targets.ts';

/** Opens one project secret for `principal`, at the boundary (null: they may not give it to commands). */
export function credentialOpener(services: AppServices, principal: Principal): CredentialOpener {
  return async (projectId, name) => {
    try {
      return (await secretEnvFor(services, principal, projectId).resolve()).get(name) ?? null;
    } catch {
      return null;
    }
  };
}

/** The names of the project secrets `principal`'s commands receive (adding a target checks its credential's). */
export const secretNamesOf = (services: AppServices, principal: Principal) => async (projectId: string) => {
  try {
    return await secretEnvFor(services, principal, projectId).names();
  } catch {
    return [];
  }
};

/** The person as the machines know them (accounts phase 5: an admin, or a person reaching only their assigned machines). */
export const actorOf = (principal: Principal): Actor => actorFor(principal);

async function guarded<T>(work: () => Promise<T>): Promise<SshAnswer<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof SshRefusal) return { ok: false, code: error.code, message: error.message };
    return { ok: false, code: 'unavailable', message: 'The SSH target could not be reached just now.' };
  }
}

export function sshToolAccess(
  services: AppServices,
  principal: Principal,
  ssh: SshTargetsService,
  options: { readonly credential?: CredentialOpener } = {},
): SshAccess {
  const actor = actorOf(principal);
  const credential = options.credential ?? credentialOpener(services, principal);
  const owned = async (projectId: string, targetId: string): Promise<void> => {
    const target = await ssh.targets.target(targetId);
    const level = await ssh.targets.levelOf(targetId, actor.userId);
    // A target of another project, or one this person may not see, is not named: it answers like a missing one.
    if (target.projectId !== projectId || (target.ownerId !== actor.userId && level.level === 'none'))
      throw new SshRefusal('not_found', `SSH target ${targetId} is not one you may see in this project.`);
  };
  return {
    list: (projectId, ctx) =>
      guarded(async () => {
        const targets: SshTargetView[] = [];
        let notVisible = 0;
        for (const { target, level } of await ssh.targets.listWithLevels(actor.userId, projectId)) {
          if (target.ownerId !== actor.userId && level.level === 'none') {
            notVisible += 1;
            continue;
          }
          const lease = await ssh.leaseFor(target.id, actor.userId, ctx.sessionId);
          targets.push({
            targetId: target.id,
            name: target.name,
            host: target.host,
            port: target.port,
            level: level.level,
            readCommands: target.readCommands,
            via: {
              machineId: target.viaMachineId,
              connected: machinesOf(services)?.isConnected(target.viaMachineId) ?? false,
            },
            hostKey: `${target.hostKey.type} ${target.hostKey.fingerprint}`,
            lease: lease === null ? null : { level: lease.level, expiresAt: lease.expiresAt.toISOString() },
          });
        }
        return { targets, notVisible };
      }),
    openLease: (projectId, request, ctx) =>
      guarded(async () => {
        await owned(projectId, request.targetId);
        const lease = await ssh.startLease(actor, {
          targetId: request.targetId,
          level: request.level,
          purpose: request.purpose,
          sessionId: ctx.sessionId,
          ...(request.minutes === undefined ? {} : { minutes: request.minutes }),
        });
        return { level: lease.level, expiresAt: lease.expiresAt.toISOString() };
      }),
    run: (projectId, request, ctx) =>
      guarded(async () => {
        await owned(projectId, request.targetId);
        const result = await ssh.run(
          actor,
          {
            targetId: request.targetId,
            sessionId: ctx.sessionId,
            command: request.command,
            as: request.as,
            signal: ctx.signal,
            ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
          },
          credential,
        );
        return {
          class: result.class,
          exitCode: result.exitCode,
          termination: result.termination,
          output: result.output,
          truncated: result.truncated,
        };
      }),
  };
}
