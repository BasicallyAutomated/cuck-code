/**
 * SSH targets themselves (A6.1): adding one, its rules and who may use it how far (./levels.ts). Adding a target
 * needs Direct on the worker it is reached through (a command there runs as the worker's login user) and a project
 * secret of the credential's NAME that the person may already give the project's commands; the value is never read
 * here. The host key is pinned at add time, from a line the person confirmed (a scan, ./service.ts, or pasted).
 */
import { randomUUID } from 'node:crypto';
import { parseHostKey, validHost, validPort, validUser } from '../../../packages/cli/src/worker/ssh.ts';
import { atLeast } from '../machines/rules.ts';
import type { Actor, MachinesService } from '../machines/service.ts';
import { sshLevel, validReadPrefix, type SshResolution } from './levels.ts';
import { getTarget, listTargets, logSshEvent, rulesOfTarget, type SshDb, type SshTargetRecord } from './repo.ts';

export class SshRefusal extends Error {
  override readonly name = 'SshRefusal';
  readonly code:
    | 'not_found'
    | 'forbidden'
    | 'invalid'
    | 'level'
    | 'no_lease'
    | 'not_a_read'
    | 'offline'
    | 'credential'
    | 'host_key'
    | 'unavailable';
  constructor(code: SshRefusal['code'], message: string) {
    super(message);
    this.code = code;
  }
}

/** The names of the project secrets the person's commands in a project would receive (A3.14's `names()`). */
export type SecretNamesOf = (projectId: string) => Promise<readonly string[]>;

export interface NewSshTarget {
  readonly projectId: string;
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly credentialSecret: string;
  /** The device's public host key, as a known-hosts or keyscan line or `type base64`. */
  readonly hostKey: string;
  readonly viaMachineId: string;
  readonly viaRoot: string;
  readonly readCommands: readonly string[];
}

const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

export class SshTargets {
  readonly #db: SshDb;
  readonly #machines: MachinesService;
  readonly #now: () => Date;
  /** Called after a change that may lower someone's level (a DENY, a removed rule, disabling): ends leases above it. */
  #onLowered: (targetId: string, actorId: string) => Promise<void> = () => Promise.resolve();

  constructor(options: { readonly db: SshDb; readonly machines: MachinesService; readonly now: () => Date }) {
    this.#db = options.db;
    this.#machines = options.machines;
    this.#now = options.now;
  }

  onLowered(handler: (targetId: string, actorId: string) => Promise<void>): void {
    this.#onLowered = handler;
  }

  async target(targetId: string): Promise<SshTargetRecord> {
    const target = await getTarget(this.#db, targetId);
    if (target === null) throw new SshRefusal('not_found', 'No such SSH target.');
    return target;
  }

  /** The person's organisations, for org rules: there is one person and no organisations (L.8). */
  #orgIds(_userId: string): Promise<readonly string[]> {
    return Promise.resolve([]);
  }

  async levelOf(targetId: string, userId: string): Promise<SshResolution> {
    const target = await this.target(targetId);
    return sshLevel(
      { ownerId: target.ownerId, disabled: target.disabledAt !== null, rules: await rulesOfTarget(this.#db, targetId) },
      { userId, orgIds: await this.#orgIds(userId) },
    );
  }

  /** The targets of a project (or every one), each with the person's level on it. */
  async listWithLevels(
    userId: string,
    projectId?: string,
  ): Promise<readonly { readonly target: SshTargetRecord; readonly level: SshResolution }[]> {
    const orgIds = await this.#orgIds(userId);
    const out: { target: SshTargetRecord; level: SshResolution }[] = [];
    for (const target of await listTargets(this.#db, projectId)) {
      const rules = await rulesOfTarget(this.#db, target.id);
      out.push({
        target,
        level: sshLevel({ ownerId: target.ownerId, disabled: target.disabledAt !== null, rules }, { userId, orgIds }),
      });
    }
    return out;
  }

  async create(actor: Actor, input: NewSshTarget, secretNames: SecretNamesOf): Promise<SshTargetRecord> {
    const name = input.name.trim();
    if (name === '' || name.length > 80) throw new SshRefusal('invalid', 'A target’s name is 1 to 80 characters.');
    if (!validHost(input.host)) throw new SshRefusal('invalid', 'That is not a host name or address.');
    if (!validPort(input.port)) throw new SshRefusal('invalid', 'A port is 1 to 65535.');
    if (!validUser(input.username)) throw new SshRefusal('invalid', 'That is not a user name SSH accepts here.');
    if (!SECRET_NAME.test(input.credentialSecret))
      throw new SshRefusal('invalid', 'The credential is named by its project secret’s name.');
    const hostKey = parseHostKey(input.hostKey);
    if (hostKey === null) throw new SshRefusal('invalid', 'That is not a public host key this server can pin.');
    if (input.readCommands.length > 50 || !input.readCommands.every(validReadPrefix))
      throw new SshRefusal('invalid', 'Read commands are plain words (at most 50 of them), no shell syntax.');
    if (input.viaRoot.trim() === '' || input.viaRoot.length > 500)
      throw new SshRefusal('invalid', 'Name the worker folder its commands run in.');
    const via = await this.#machines.levelOf(input.viaMachineId, actor).catch(() => null);
    if (via === null || !atLeast(via.level, 'direct'))
      throw new SshRefusal('level', 'Adding a target needs Direct on the worker it is reached through.');
    if (!(await secretNames(input.projectId)).includes(input.credentialSecret))
      throw new SshRefusal('credential', `This project gives you no secret named ${input.credentialSecret}.`);
    const id = randomUUID();
    await this.#db
      .insertInto('ssh_targets')
      .values({
        id,
        project_id: input.projectId,
        owner_id: actor.userId,
        name,
        host: input.host,
        port: input.port,
        username: input.username,
        credential_secret: input.credentialSecret,
        host_key_type: hostKey.type,
        host_key_blob: hostKey.blob,
        host_key_fingerprint: hostKey.fingerprint,
        via_machine_id: input.viaMachineId,
        via_root: input.viaRoot,
        read_commands: JSON.stringify(input.readCommands),
        created_at: this.#now(),
        disabled_at: null,
      })
      .execute();
    await logSshEvent(this.#db, id, actor.userId, 'ssh.target.added', {
      host: input.host,
      port: input.port,
      viaMachineId: input.viaMachineId,
      hostKey: hostKey.fingerprint,
    });
    return this.target(id);
  }

  async #manage(targetId: string, actor: Actor): Promise<SshTargetRecord> {
    const target = await this.target(targetId);
    if (target.ownerId !== actor.userId && !actor.serverAdmin)
      throw new SshRefusal('forbidden', 'Only the person who added the target or a server admin changes it.');
    return target;
  }

  /** Off ends every lease at once; on lets the rules decide again. */
  async setDisabled(targetId: string, actor: Actor, disabled: boolean): Promise<void> {
    await this.#manage(targetId, actor);
    await this.#db
      .updateTable('ssh_targets')
      .set({ disabled_at: disabled ? this.#now() : null })
      .where('id', '=', targetId)
      .execute();
    await logSshEvent(this.#db, targetId, actor.userId, disabled ? 'ssh.target.disabled' : 'ssh.target.enabled');
    if (disabled) await this.#onLowered(targetId, actor.userId);
  }
}
