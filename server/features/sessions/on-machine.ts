/**
 * A session placed on an SSH machine (docs/architecture/ssh-machines.md § Sessions): its turns run here, with this
 * app's engine and models, and its TOOLS run on the machine over SSH (files over SFTP, commands, tests and git over
 * exec channels), in the machine's projects folder or a folder inside it. Chosen in the session's Runs on control.
 *
 *  - The choice is kept in `agent_sessions.runs_on` as `{ kind: 'machine', machineId, name, folder }`; a row without
 *    a kind is a peer (./runs-on.ts), so the two never read each other's records.
 *  - Each turn opens a Direct lease FOR the turn on the machine (`MachinesService.openSshSession`) and ends it with the
 *    turn: the machines panel shows it, the kill switch and revoke stop it, and every call is audited.
 *  - The host is in process, so the session's permission mode and asking work exactly as on the project's own host:
 *    an edit the mode asks about is a card the person accepts or rejects. Commands receive the project's secrets by
 *    name at the moment each goes to the machine (carriers on the channel's stdin, never a command line), and every
 *    result is scrubbed of them.
 *  - A machine that is not reachable, or whose host key changed, refuses the turn with the reason (never a fallback
 *    to this computer: the person chose where the work happens).
 */
import * as z from 'zod';
import { inProcessToolHost } from '@cuckcode/agent-runtime';
import type { CodeSessionMachine, CodeSessionMachineChoice } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { HttpError, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { machinesOf } from '../machines/module.ts';
import { actorFor, MachineRefusal } from '../machines/service.ts';
import { folderInside, PROBE_MESSAGE } from '../machines/ssh/service.ts';
import { atLeast } from '../machines/rules.ts';
import { BUILT_IN_DENY, CommandPolicy, denyRules } from '../../../packages/tool-host/src/policy/commands.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { openForCode } from '../code/workspace.ts';
import { secretEnvFor } from '../project-secrets/resolver.ts';
import { workerSecretsToolHost } from '../project-secrets/worker-boundary.ts';
import type { OpenedPort } from './hosting.ts';
import { asOwner, type SessionOwner } from './store.ts';

const machineRecordSchema = z
  .object({
    kind: z.literal('machine'),
    machineId: z.string().min(1).max(200),
    name: z.string().max(200),
    folder: z.string().min(1).max(1000),
  })
  .strict();
export type MachineRunsOnRecord = z.infer<typeof machineRecordSchema>;

/** The session's SSH machine, or null (a peer, or here). */
export async function machineRunsOnOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<MachineRunsOnRecord | null> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select('runs_on').where('id', '=', sessionId).executeTakeFirst(),
  );
  if (row?.runs_on === null || row?.runs_on === undefined) return null;
  try {
    const parsed = machineRecordSchema.safeParse(JSON.parse(row.runs_on));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The SSH machines the person may use at Direct or Full (accounts phase 5: theirs to use): the choices for a session. */
export async function machineChoices(
  services: AppServices,
  userId: string,
): Promise<readonly CodeSessionMachineChoice[]> {
  const machines = machinesOf(services);
  const ssh = machines?.ssh;
  if (machines === undefined || ssh === undefined || ssh === null) return [];
  const choices: CodeSessionMachineChoice[] = [];
  for (const { machine, level } of await machines.listWithLevels(userId)) {
    if (machine.revokedAt !== null || !atLeast(level.level, 'direct')) continue;
    const record = await ssh.record(machine.id);
    if (record === null) continue;
    choices.push({ machineId: machine.id, name: machine.name, folder: record.folder });
  }
  return choices;
}

/** The session's machine as the header shows it (reachable now, or why not). */
export async function machineView(
  services: AppServices,
  record: MachineRunsOnRecord | null,
): Promise<CodeSessionMachine | null> {
  if (record === null) return null;
  const ssh = machinesOf(services)?.ssh;
  const found = ssh === undefined || ssh === null ? null : await ssh.record(record.machineId);
  if (ssh === undefined || ssh === null || found === null)
    return {
      ...record,
      state: 'unavailable',
      reason: `${record.name} is not one of this app’s SSH machines any more.`,
    };
  if (found.lastProblem === 'host_key_changed')
    return {
      ...record,
      state: 'unavailable',
      reason: `${record.name} presented a different host key: re-pin it in Machines first.`,
    };
  // A stale test is redone first (a few seconds at most): "not reachable" only when a test actually failed.
  const reach = await ssh.reachability(found);
  const reason = reach.online
    ? null
    : `${record.name} cannot be reached now: ${reach.reason ?? PROBE_MESSAGE.unreachable}`;
  return { ...record, state: reason === null ? 'ready' : 'unavailable', reason };
}

/** Checks a choice and answers the record to keep (a refusal says why). */
export async function chooseMachine(
  services: AppServices,
  principal: Principal,
  choice: { readonly machineId: string; readonly folder: string },
): Promise<MachineRunsOnRecord> {
  const machines = machinesOf(services);
  const ssh = machines?.ssh;
  if (machines === undefined || ssh === undefined || ssh === null)
    throw new HttpError('unavailable', 'Machines are not ready yet.');
  const record = await ssh.record(choice.machineId);
  const level = record === null ? null : await machines.levelOf(choice.machineId, actorFor(principal));
  // One not assigned to the person (accounts phase 5) is answered as one that is not there: its name never shows.
  if (record === null || level === null || level.reason === 'unassigned')
    throw validation('That is not one of this app’s SSH machines.');
  const machine = await machines.machine(choice.machineId);
  if (machine.revokedAt !== null) throw validation('That machine was revoked.');
  if (!atLeast(level.level, 'direct'))
    throw validation(
      `${machine.name} may be used up to ${level.level}: a session needs Direct (its ceiling, in Machines).`,
    );
  const folder = folderInside(record.folder, choice.folder);
  if (folder === null) throw validation(`The folder must be ${record.folder} or a folder inside it.`);
  return { kind: 'machine', machineId: choice.machineId, name: machine.name, folder };
}

/**
 * The tool host of one turn of a session placed on an SSH machine, or null when it is not placed on one. Throws
 * `unavailable` (with the reason) when the machine cannot be used now.
 */
export async function machineTurnHost(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId: string,
): Promise<OpenedPort | null> {
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const record = await machineRunsOnOf(services, owner, sessionId);
  if (record === null) return null;
  const machines = machinesOf(services);
  if (machines === undefined) throw new HttpError('unavailable', 'Machines are not ready yet.');
  // The project's own rules (its denied and allowed commands, its protected paths) hold there as on its own host.
  const project = await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
    openForCode(db, services, principal, projectId, 'work'),
  );
  let opened: Awaited<ReturnType<typeof machines.openSshSession>>;
  try {
    opened = await machines.openSshSession(actorFor(principal), {
      machineId: record.machineId,
      folder: record.folder,
      sessionId,
      purpose: `Session · ${record.folder}`,
      commands: new CommandPolicy({
        deny: [...BUILT_IN_DENY, ...denyRules(project.settings.denyCommands, 'project')],
        allow: [...project.settings.allowCommands],
      }),
      protectedPaths: [...project.settings.protectedPaths],
    });
  } catch (error) {
    if (error instanceof MachineRefusal)
      throw new HttpError(
        'unavailable',
        `This session works on ${record.name}, which cannot be used now: ${error.message} Fix it in Machines, or move the session back here.`,
      );
    throw error;
  }
  const secrets = secretEnvFor(services, principal, projectId);
  return {
    port: workerSecretsToolHost(inProcessToolHost(opened.host), secrets),
    secrets,
    dispose: () => opened.end(false),
  };
}
