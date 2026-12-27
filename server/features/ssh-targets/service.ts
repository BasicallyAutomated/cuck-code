/**
 * SSH target leases, commands and the kill switch (A6.1, A6.2; DESIGN § Phases 6). docs/architecture/ssh-targets.md
 * has the whole story; in short:
 *  - a LEASE (one person or session, one target, read or write, at most 8 hours) rides a Direct lease on the worker,
 *    so the machine's own kill switch, DENY or revoke stops it too; a command without the session's lease is refused;
 *  - every COMMAND is classified here (./levels.ts), its level re-resolved, audited BEFORE it is sent (class and
 *    program only), its CREDENTIAL opened by name only now and sent in the call's env, its output scrubbed;
 *  - the HOST KEY is pinned (a mismatch is refused, audited, logged); the KILL SWITCH aborts what runs and ends it all.
 */
import { randomUUID } from 'node:crypto';
import { SSH_KEY_CARRIER, sshScript, type PinnedHostKey } from '../../../packages/cli/src/worker/ssh.ts';
import type { Secret } from '../../core/secrets/index.ts';
import type { LeasedHost } from '../machines/leases.ts';
import { MachineRefusal, type Actor, type MachinesService } from '../machines/service.ts';
import { classifyCommand, programOf, sshAtLeast, type CommandClass, type SshLevel } from './levels.ts';
import { logSshEvent, openSshLeases, toSshLease, type SshDb, type SshLeaseRecord } from './repo.ts';
import { credentialRegistry, settle, type SshCommandResult } from './outcome.ts';
import { scanHostKeys } from './scan.ts';
import { SshRefusal, SshTargets } from './targets.ts';

export type { SshCommandResult } from './outcome.ts';

/** Opens one of a project's secrets for the person running the command, at the exec boundary (null: not theirs). */
export type CredentialOpener = (projectId: string, name: string) => Promise<Secret | null>;

export const MAX_LEASE_MINUTES = 480;
const [DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS] = [60_000, 600_000];

interface Live {
  readonly host: LeasedHost;
  readonly running: Set<AbortController>;
  inflight: number;
}

export class SshTargetsService {
  readonly targets: SshTargets;
  readonly #db: SshDb;
  readonly #machines: MachinesService;
  readonly #now: () => Date;
  readonly #live = new Map<string, Live>();

  constructor(options: { readonly db: SshDb; readonly machines: MachinesService; readonly now: () => Date }) {
    this.#db = options.db;
    this.#machines = options.machines;
    this.#now = options.now;
    this.targets = new SshTargets(options);
    this.targets.onLowered((targetId, actorId) => this.#endOverLevel(targetId, actorId));
  }

  /** Opens a lease for `actor` (and their session) on a target, through a Direct lease on its worker. */
  async startLease(
    actor: Actor,
    request: {
      readonly targetId: string;
      readonly level: SshLevel;
      readonly purpose: string;
      readonly sessionId: string | null;
      readonly minutes?: number;
    },
  ): Promise<SshLeaseRecord> {
    const target = await this.targets.target(request.targetId);
    const resolution = await this.targets.levelOf(target.id, actor.userId);
    if (!sshAtLeast(resolution.level, request.level))
      throw new SshRefusal('level', `You may use this target up to ${resolution.level} (${resolution.reason}).`);
    const purpose = request.purpose.trim().slice(0, 200) || 'ssh';
    const minutes = Math.max(1, Math.min(MAX_LEASE_MINUTES, Math.trunc(request.minutes ?? 60)));
    const id = randomUUID();
    let live: Live | null = null;
    let host: LeasedHost;
    try {
      host = await this.#machines.startLease(actor, {
        machineId: target.viaMachineId,
        level: 'direct',
        purpose: `ssh ${target.name}: ${purpose}`.slice(0, 200),
        root: target.viaRoot,
        mode: 'ask',
        ...(request.sessionId === null ? {} : { sessionId: request.sessionId }),
        // The worker asks before a command; this lease sends only its own ssh commands, decided on the hub.
        onPermission: (asked) =>
          Promise.resolve(asked.tool === 'cmd.run' && live !== null && live.inflight > 0 ? 'allow_once' : 'deny'),
      });
    } catch (error) {
      if (error instanceof MachineRefusal)
        throw new SshRefusal(error.code === 'offline' ? 'offline' : 'level', `The worker: ${error.message}`);
      throw error;
    }
    live = { host, running: new Set(), inflight: 0 };
    const now = this.#now();
    const row = await this.#db
      .insertInto('ssh_target_leases')
      .values({
        id,
        target_id: target.id,
        user_id: actor.userId,
        level: request.level,
        session_id: request.sessionId,
        purpose,
        machine_lease_id: host.lease.id,
        started_at: now,
        expires_at: new Date(now.getTime() + minutes * 60_000),
        ended_at: null,
        end_reason: null,
        ended_by: null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    this.#live.set(id, live);
    await logSshEvent(this.#db, target.id, actor.userId, 'ssh.lease.started', {
      leaseId: id,
      level: request.level,
      minutes,
      machineLeaseId: host.lease.id,
    });
    return toSshLease(row);
  }

  /** The open, unexpired lease a session holds on a target (null: none — the command is refused). */
  async leaseFor(targetId: string, userId: string, sessionId: string | null): Promise<SshLeaseRecord | null> {
    for (const lease of await openSshLeases(this.#db, targetId)) {
      if (lease.userId !== userId || lease.sessionId !== sessionId) continue;
      if (lease.expiresAt.getTime() <= this.#now().getTime()) {
        await this.#end(lease, 'expired', null);
        continue;
      }
      return lease;
    }
    return null;
  }

  /** A session's open leases, on any target. */
  async leasesOfSession(sessionId: string): Promise<readonly SshLeaseRecord[]> {
    return (await openSshLeases(this.#db)).filter((lease) => lease.sessionId === sessionId);
  }

  /** Runs one command on a target through the session's lease. */
  async run(
    actor: Actor,
    request: {
      readonly targetId: string;
      readonly sessionId: string | null;
      readonly command: string;
      /** How the caller sent it: a `read` that is not one is refused, never run as a write. */
      readonly as: CommandClass;
      readonly timeoutMs?: number;
      readonly signal?: AbortSignal;
    },
    credential: CredentialOpener,
  ): Promise<SshCommandResult> {
    const target = await this.targets.target(request.targetId);
    const lease = await this.leaseFor(target.id, actor.userId, request.sessionId);
    if (lease === null) throw new SshRefusal('no_lease', `This session holds no lease on ${target.name}.`);
    const live = this.#live.get(lease.id);
    if (live === undefined || lease.machineLeaseId === null || !this.#machines.liveLease(lease.machineLeaseId)) {
      await this.#end(lease, 'revoked', null);
      throw new SshRefusal('offline', 'The worker lease under this target’s lease has ended.');
    }
    const kind = classifyCommand(request.command, target.readCommands);
    if (request.as === 'read' && kind === 'write')
      throw new SshRefusal('not_a_read', 'That command is not one of this target’s read commands.');
    const needed: SshLevel = kind === 'write' ? 'write' : 'read';
    const now = await this.targets.levelOf(target.id, actor.userId);
    if (!sshAtLeast(now.level, needed) || !sshAtLeast(lease.level, needed))
      throw new SshRefusal('level', `A ${kind} needs a ${needed} lease; this one is ${lease.level}.`);
    let auditId: string;
    try {
      const row = await this.#db
        .insertInto('ssh_target_audit')
        .values({ lease_id: lease.id, class: kind, program: programOf(request.command), outcome: null })
        .returning('id')
        .executeTakeFirstOrThrow();
      auditId = row.id;
    } catch {
      throw new SshRefusal('unavailable', 'The command could not be audited; it was not sent.');
    }
    const finish = (outcome: string) =>
      this.#db.updateTable('ssh_target_audit').set({ outcome }).where('id', '=', auditId).execute();
    // The boundary: the credential is opened now, for this command only.
    const secret = await credential(target.projectId, target.credentialSecret);
    if (secret === null) {
      await finish('error');
      throw new SshRefusal('credential', `You may not use the project secret ${target.credentialSecret}.`);
    }
    const value = secret.reveal();
    const registry = credentialRegistry(target.credentialSecret, value);
    const pinned: PinnedHostKey = target.hostKey;
    const controller = new AbortController();
    const stop = (): void => {
      controller.abort();
    };
    request.signal?.addEventListener('abort', stop, { once: true });
    live.running.add(controller);
    live.inflight += 1;
    const timeoutMs = Math.max(1_000, Math.min(MAX_TIMEOUT_MS, request.timeoutMs ?? DEFAULT_TIMEOUT_MS));
    try {
      const result = await live.host.call(
        {
          id: randomUUID(),
          tool: 'cmd.run',
          input: {
            command: sshScript({ ...target, user: target.username, hostKey: pinned, command: request.command }),
            env: { [SSH_KEY_CARRIER]: value },
            timeoutMs,
          },
          timeoutMs: timeoutMs + 5_000,
        },
        { signal: controller.signal },
      );
      return await settle({
        result,
        aborted: controller.signal.aborted,
        kind,
        registry,
        pinned,
        finish,
        onMismatch: (presented) =>
          logSshEvent(this.#db, target.id, actor.userId, 'ssh.host_key.mismatch', {
            leaseId: lease.id,
            pinned: pinned.fingerprint,
            presented,
          }),
      });
    } finally {
      live.inflight -= 1;
      live.running.delete(controller);
      request.signal?.removeEventListener('abort', stop);
    }
  }

  /** Ends one lease: its holder, the target's owner or a server admin. */
  async endLease(leaseId: string, actor: Actor): Promise<void> {
    const lease = (await openSshLeases(this.#db)).find((open) => open.id === leaseId);
    if (lease === undefined) return;
    const target = await this.targets.target(lease.targetId);
    if (lease.userId !== actor.userId && target.ownerId !== actor.userId && !actor.serverAdmin)
      throw new SshRefusal('forbidden', 'Only its holder, the target’s owner or a server admin ends a lease.');
    await this.#end(lease, 'done', actor.userId);
  }

  /** The kill switch: every open lease on a target (or every one the actor may end); answers how many it ended. */
  async killSwitch(actor: Actor, targetId?: string): Promise<number> {
    let ended = 0;
    for (const lease of await openSshLeases(this.#db, targetId)) {
      const target = await this.targets.target(lease.targetId);
      if (lease.userId !== actor.userId && target.ownerId !== actor.userId && !actor.serverAdmin) continue;
      await this.#end(lease, 'killed', actor.userId);
      ended += 1;
    }
    if (targetId !== undefined) await logSshEvent(this.#db, targetId, actor.userId, 'ssh.killswitch', { ended });
    return ended;
  }

  /** Reads a device's host keys through a worker the person holds Direct on (./scan.ts), for them to confirm. */
  scanHostKeys(
    actor: Actor,
    request: { readonly machineId: string; readonly root: string; readonly host: string; readonly port: number },
  ): Promise<readonly PinnedHostKey[]> {
    return scanHostKeys(this.#machines, actor, request);
  }

  async #endOverLevel(targetId: string, actorId: string): Promise<void> {
    for (const lease of await openSshLeases(this.#db, targetId)) {
      const level = await this.targets.levelOf(targetId, lease.userId);
      if (!sshAtLeast(level.level, lease.level)) await this.#end(lease, 'revoked', actorId);
    }
  }

  async #end(
    lease: SshLeaseRecord,
    reason: 'done' | 'killed' | 'revoked' | 'expired',
    actorId: string | null,
  ): Promise<void> {
    const live = this.#live.get(lease.id);
    this.#live.delete(lease.id);
    for (const controller of live?.running ?? []) controller.abort();
    const row = await this.#db
      .updateTable('ssh_target_leases')
      .set({ ended_at: this.#now(), end_reason: reason, ended_by: actorId })
      .where('id', '=', lease.id)
      .where('ended_at', 'is', null)
      .returning('id')
      .executeTakeFirst();
    if (row !== undefined)
      await logSshEvent(this.#db, lease.targetId, actorId, 'ssh.lease.ended', { leaseId: lease.id, reason });
    if (lease.machineLeaseId !== null && this.#machines.liveLease(lease.machineLeaseId) !== undefined) {
      const holder = { userId: lease.userId, serverAdmin: false };
      await this.#machines
        .endLease(lease.machineLeaseId, holder, reason === 'killed' ? 'killed' : 'done')
        .catch(() => undefined);
    }
  }

  close(): void {
    for (const live of this.#live.values()) for (const controller of live.running) controller.abort();
    this.#live.clear();
  }
}
