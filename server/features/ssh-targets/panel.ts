/**
 * The SSH targets panel's HTTP API (src/api/contract/ssh-targets.ts) over ./service.ts: what a person sees of a
 * project's targets and what they may change. A target shows to whoever added it, to a server admin, and to anyone
 * holding a level above none on it; anything else about one answers `not_found`, never `forbidden`, so its existence
 * does not leak. Its rules and every lease show to its managers; anyone else sees only their own leases. The person
 * must be able to give the project's commands its secrets at all (A3.14's rights): the targets' credentials are
 * those secrets.
 */
import type { SshLeaseView, SshTargetEntry, SshTargetsData } from '../../../src/api/contract/index.ts';
import { HttpError, notFound } from '../../core/errors.ts';
import type { Actor, MachinesService } from '../machines/service.ts';
import type { SshResolution } from './levels.ts';
import { openSshLeases, type SshDb, type SshTargetRecord } from './repo.ts';
import type { SshTargetsService } from './service.ts';
import { SshRefusal } from './targets.ts';

const CODE_OF: Readonly<
  Record<SshRefusal['code'], 'not_found' | 'forbidden' | 'conflict' | 'validation' | 'unavailable'>
> = {
  not_found: 'not_found',
  forbidden: 'forbidden',
  invalid: 'validation',
  level: 'forbidden',
  no_lease: 'conflict',
  not_a_read: 'validation',
  offline: 'conflict',
  credential: 'validation',
  host_key: 'conflict',
  unavailable: 'unavailable',
};

/** Runs a service call, answering its refusals as the API's errors. */
export async function answering<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof SshRefusal) throw new HttpError(CODE_OF[error.code], error.message);
    throw error;
  }
}

const manages = (target: SshTargetRecord, actor: Actor): boolean =>
  target.ownerId === actor.userId || actor.serverAdmin;
const sees = (target: SshTargetRecord, level: SshResolution, actor: Actor): boolean =>
  manages(target, actor) || level.level !== 'none';

export class SshTargetsPanel {
  readonly #db: SshDb;
  readonly #service: SshTargetsService;
  readonly #machines: MachinesService;

  constructor(db: SshDb, service: SshTargetsService, machines: MachinesService) {
    this.#db = db;
    this.#service = service;
    this.#machines = machines;
  }

  async #entry(target: SshTargetRecord, level: SshResolution, actor: Actor): Promise<SshTargetEntry> {
    const canManage = manages(target, actor);
    const leases: SshLeaseView[] = (await openSshLeases(this.#db, target.id))
      .filter((lease) => canManage || lease.userId === actor.userId)
      .map((lease) => ({
        id: lease.id,
        userId: lease.userId,
        mine: lease.userId === actor.userId,
        level: lease.level,
        purpose: lease.purpose,
        sessionId: lease.sessionId,
        startedAt: lease.startedAt.toISOString(),
        expiresAt: lease.expiresAt.toISOString(),
      }));
    return {
      id: target.id,
      name: target.name,
      host: target.host,
      port: target.port,
      username: target.username,
      credentialSecret: target.credentialSecret,
      hostKey: {
        type: target.hostKey.type,
        fingerprint: target.hostKey.fingerprint,
        line: `${target.hostKey.type} ${target.hostKey.blob}`,
      },
      via: { machineId: target.viaMachineId, online: this.#machines.isConnected(target.viaMachineId) },
      viaRoot: target.viaRoot,
      readCommands: target.readCommands,
      disabled: target.disabledAt !== null,
      level: level.level,
      levelReason: level.reason,
      canManage,
      leases,
      createdAt: target.createdAt.toISOString(),
    };
  }

  async list(projectId: string, actor: Actor, now: Date): Promise<SshTargetsData> {
    const targets: SshTargetEntry[] = [];
    let hidden = 0;
    for (const { target, level } of await this.#service.targets.listWithLevels(actor.userId, projectId)) {
      if (sees(target, level, actor)) targets.push(await this.#entry(target, level, actor));
      else hidden += 1;
    }
    return { targets, hidden, generatedAt: now.toISOString() };
  }

  /** The target as the actor now sees it; `not_found` for one of another project or one they may not see. */
  async entry(projectId: string, targetId: string, actor: Actor): Promise<SshTargetEntry> {
    const target = await answering(() => this.#service.targets.target(targetId));
    const level = await this.#service.targets.levelOf(targetId, actor.userId);
    if (target.projectId !== projectId || !sees(target, level, actor)) throw notFound('The SSH target');
    return this.#entry(target, level, actor);
  }

  /** A change to a target the actor may see; answers it as it now is. */
  async change(
    projectId: string,
    targetId: string,
    actor: Actor,
    work: () => Promise<unknown>,
  ): Promise<SshTargetEntry> {
    await this.entry(projectId, targetId, actor);
    await answering(work);
    return this.entry(projectId, targetId, actor);
  }

  async kill(projectId: string, targetId: string, actor: Actor): Promise<{ readonly ended: number }> {
    await this.entry(projectId, targetId, actor);
    return { ended: await answering(() => this.#service.killSwitch(actor, targetId)) };
  }
}
