/**
 * The machines port the `machines` tools use (packages/agent-runtime/src/tools/machines/index.ts), for one person: the
 * runtime of that person's session is built with it (server/features/sessions/service.ts). A machine is visible to
 * its owner and to anyone holding a level above none on it (./rules.ts `canSee`); the rest are only counted.
 *
 * `run` is `run_on_machine`: one command through ./commands.ts (a lease of its own, audited, ended after), the same
 * road the panel's command box takes. On an SSH machine (./ssh/) it runs over SSH from the app; a refusal (its
 * ceiling, offline, its host key changed) comes back for the model to read. The turn's signal is passed down, so Stop
 * ends the command at once; a call that stopped before the machine answered answers its reason (./call-deadline.ts:
 * `cancelled_by_person`, `lease_ended`, `machine_not_answering`).
 *
 * Each machine's `modes` (what it can run): an SSH machine `tools` and `shell` (its folder by default); a machine
 * paired here `tools` only (a folder needed, no SSH road); an AutoHUB agent `tools` where the hub offers a tool road
 * (only an agent with the worker gets one), `shell` where the hub offers its SSH. A tool call the agent's worker turns
 * down (its folder) answers `no_tools`, for the tool to gate the shell; nothing is remembered from it.
 */
import { posix } from 'node:path';
import type {
  DirectCopyAnswer,
  DirectCopyRequest,
  MachineRunMode,
  MachineView,
  MachinesPort,
  OpenFilesAnswer,
  RunOnMachineAnswer,
} from '../../../packages/agent-runtime/src/tools/machines/index.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import type { FileHost } from '../../../packages/agent-runtime/src/tools/machines/copy.ts';
import { findMachine } from '../../../packages/agent-runtime/src/tools/machines/resolve.ts';
import { localFileHost } from './files/local.ts';
import { bulkReceiver } from './files/bulk.ts';
import { shellFileHost, toolFileHost, type FileHostCall, type ScriptRun } from './files/remote.ts';
import { hostAliases } from './swarm-ssh/config.ts';
import type { SwarmSsh } from './swarm-ssh/service.ts';
import type { LeasedHost } from './leases.ts';
import { machineDisplayName } from '../../../packages/agent-runtime/src/tools/machines/index.ts';
import { lanAddresses, osHostname } from '../sessions/environment-facts.ts';
import type { AppLinkAgentRoute } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../../core/errors.ts';
import type { HeldShell, MachineCommands } from './commands.ts';
import { answering } from './panel.ts';
import { hardwareLine, layoutText, type MachineDevices } from './devices.ts';
import {
  MachineCallEnded,
  MachineRefusal,
  NO_TOOL_HOST_REASON,
  NoToolHostRefusal,
  type Actor,
  type MachinesService,
} from './service.ts';

/** What the app knows of an AutoHUB agent: the roads the hub offers, and whether it showed it lacks the tool host. */
export interface HubMachineFacts {
  readonly routes: readonly AppLinkAgentRoute[];
  /** What the hub told of the machine itself (absent: it did not say). */
  readonly hostname?: string;
  readonly addresses?: readonly string[];
}

/** An agent's modes, and why it takes no tool calls. */
export function hubModes(facts: HubMachineFacts): {
  readonly modes: readonly MachineRunMode[];
  readonly noToolsBecause: string | null;
} {
  const toolRoad = facts.routes.includes('relay') || facts.routes.includes('lan-tool-host');
  const noToolsBecause = toolRoad ? null : 'AutoHUB offers no tool road to this agent';
  const modes: MachineRunMode[] = [];
  if (noToolsBecause === null) modes.push('tools');
  if (facts.routes.includes('ssh')) modes.push('shell');
  return { modes, noToolsBecause };
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * What the app can read of a machine's identity: an SSH machine's host (its address, or its name), the app's own
 * host's interfaces (the machine on this very host), otherwise the name it paired with (an agent pairs under its
 * hostname). The addresses the hub does not tell the app stay absent: absent means unknown, never "none".
 */
function identityOf(
  machine: { readonly name: string; readonly isHubHost?: boolean },
  sshHost: string | null,
  hub?: HubMachineFacts,
): { readonly hostname?: string; readonly addresses?: readonly string[]; readonly displayName: string } {
  const addresses =
    sshHost !== null && IPV4.test(sshHost)
      ? [sshHost]
      : machine.isHubHost === true
        ? lanAddresses()
        : (hub?.addresses ?? []);
  const hostname =
    sshHost !== null && !IPV4.test(sshHost)
      ? sshHost
      : machine.isHubHost === true
        ? osHostname()
        : (hub?.hostname ?? machine.name);
  const shown = { name: machine.name, hostname, addresses };
  return { hostname, addresses, displayName: machineDisplayName(shown) };
}

/** What the port reaches beyond the machines themselves (absent: no `copy_files` project side, no swarm SSH). */
export interface MachinesToolExtras {
  /** The session's project folder on this machine (copy_files' project side). */
  readonly projectDir?: (projectId: string) => Promise<string | null>;
  /** The swarm's SSH, set up for commands that ssh, scp or rsync to another machine (./swarm-ssh/). */
  readonly swarm?: SwarmSsh;
  /**
   * The machines the person turned off for a session (../sessions/limits.ts, a subagent's with its parents'): never
   * listed, run on, copied to or handed an SSH key for.
   */
  readonly offFor?: (session: AgentSession) => Promise<ReadonlySet<string>>;
  /** The machines these connections are (./devices.ts): each view's `device`, and the list's `layout`. */
  readonly devices?: MachineDevices;
}

/** What the tools say of a machine turned off for this session. */
export const offForSessionMessage = (name: string): string =>
  `${name} is turned off for this session: the person unticked it in the session's settings (Machines). Do not use ` +
  'it, nor reach it another way; use another machine, or ask the person to tick it.';

/** A path on a machine as a lease's root and the path inside it: an SSH machine's own folder, else the parent. */
export function leaseRootOf(
  path: string,
  sshFolder: string | null,
): { readonly root: string; readonly path: string } | { readonly error: string } {
  if (sshFolder !== null) {
    const absolute = posix.normalize(path.startsWith('/') ? path : posix.join(sshFolder, path));
    const inside = posix.relative(sshFolder, absolute);
    if (inside.startsWith('..') || posix.isAbsolute(inside))
      return { error: `${path} is outside the machine’s folder (${sshFolder}); an SSH machine reaches only that.` };
    return { root: sshFolder, path: inside === '' ? '.' : inside };
  }
  if (!path.startsWith('/')) return { error: `${path}: give an absolute path on the machine.` };
  const absolute = posix.normalize(path).replace(/\/+$/, '') || '/';
  if (absolute === '/') return { root: '/', path: '.' };
  return { root: posix.dirname(absolute), path: posix.basename(absolute) };
}

/** A leased host's call as a FileHost reads it. */
const callOf =
  (host: LeasedHost): FileHostCall =>
  async (tool, input, signal) => {
    const result = await host.call({ id: randomUUID(), tool, input }, { signal });
    return result.ok
      ? { ok: true, output: result.output }
      : { ok: false, message: result.error.message, code: result.error.code };
  };

const quote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/** The shell a direct A → B copy runs on A (rsync when both have it, else tar or cat over ssh). */
export function directCopyScript(alias: string, from: string, to: string, excludes: readonly string[]): string {
  const q = quote;
  const rsyncExcludes = excludes.map((name) => `--exclude=${q(name)}`).join(' ');
  const tarExcludes = excludes.map((name) => `--exclude=${q(name)}`).join(' ');
  const remote = (command: string): string => `ssh ${alias} ${q(command)}`;
  return [
    'set -e',
    `s=${q(from)}`,
    `${remote('true')} || { echo 'cannot ssh to it from here' >&2; exit 120; }`,
    `if command -v rsync >/dev/null 2>&1 && ${remote('command -v rsync >/dev/null')}; then`,
    `  if [ -d "$s" ]; then ${remote(`mkdir -p ${q(to)}`)}; rsync -a --partial ${rsyncExcludes} "$s/" ${alias}:${q(to + '/')}; else ${remote(`mkdir -p ${q(posix.dirname(to))}`)}; rsync -a --partial "$s" ${alias}:${q(to)}; fi`,
    '  echo via=rsync',
    'else',
    `  if [ -d "$s" ]; then tar -C "$s" -cf - ${tarExcludes} . | ${remote(`mkdir -p ${q(to)} && tar -C ${q(to)} -xf -`)}; else ${remote(`mkdir -p ${q(posix.dirname(to))} && cat > ${q(to)}`)} < "$s"; fi`,
    '  echo via=tar',
    'fi',
  ].join('\n');
}

/**
 * An SSH machine and an AutoHUB agent that are the same host (2026-12-02: 'buildbox (SSH)' and 'buildhost', both
 * 10.20.12.141): the same address, or the same machine (`device`). Both must be the person's own.
 */
export function sameHostPairs(
  visible: readonly MachineView[],
): readonly { readonly ssh: MachineView; readonly hub: MachineView }[] {
  const pairs: { ssh: MachineView; hub: MachineView }[] = [];
  const hubs = visible.filter((view) => view.reachedBy === 'autohub' && view.mine);
  for (const ssh of visible.filter((view) => view.reachedBy === 'ssh' && view.mine)) {
    const addresses = new Set(ssh.addresses ?? []);
    const hub = hubs.find(
      (candidate) =>
        !pairs.some((pair) => pair.hub === candidate) &&
        ((candidate.addresses ?? []).some((address) => addresses.has(address)) ||
          (ssh.device !== undefined && candidate.device?.id === ssh.device.id)),
    );
    if (hub !== undefined) pairs.push({ ssh, hub });
  }
  return pairs;
}

/** The list with each same-host pair as ONE machine: its SSH entry, naming both roads (SSH first). */
export function mergeSameHost(visible: readonly MachineView[]): MachineView[] {
  const pairs = sameHostPairs(visible);
  const hidden = new Set(pairs.map((pair) => pair.hub.machineId));
  return visible
    .filter((view) => !hidden.has(view.machineId))
    .map((view) => {
      const pair = pairs.find((candidate) => candidate.ssh === view);
      if (pair === undefined) return view;
      const routes = [pair.ssh, pair.hub].map((road) => ({
        machineId: road.machineId,
        reachedBy: road.reachedBy,
        connected: road.connected,
      }));
      // Reachable either way: the hub's shell and tool roads are offered when SSH is not up.
      const modes = [...new Set([...view.modes, ...pair.hub.modes])];
      return { ...view, connected: view.connected || pair.hub.connected, modes, routes };
    });
}

/** What an SSH attempt answers when SSH cannot reach the machine (the hub is tried next). */
class SshUnreachable extends Error {}

/** The API codes that say SSH could not reach the machine (not that the command failed). */
const SSH_UNREACHABLE = new Set<string>(['conflict', 'unavailable', 'ssh_unreachable', 'ssh_timeout']);

/**
 * The `machines` tools of one person (`person`: who they are to the machines, accounts phase 5; a bare id is a person
 * who is not an admin, so they reach only what is assigned to them, as `MachinesService.levelOf` says).
 */
export function machinesToolPort(
  service: MachinesService,
  person: Actor | string,
  commands?: MachineCommands,
  hubOf?: (machineId: string) => HubMachineFacts | undefined,
  extras: MachinesToolExtras = {},
): MachinesPort {
  const actor: Actor = typeof person === 'string' ? { userId: person, serverAdmin: false } : person;
  const userId = actor.userId;
  /**
   * The machines the person may see. `freshen` (list_machines, which an agent acts on): an SSH machine whose last
   * probe is stale is probed again first, all of them at once, each waited for a few seconds
   * (`SshMachines.reachability`), so a machine that answers is listed as connected and one that does not says why.
   */
  const views = async (
    session?: AgentSession,
    freshen = false,
  ): Promise<{
    readonly visible: MachineView[];
    readonly notVisible: number;
    readonly offForSession: { readonly machineId: string; readonly name: string }[];
    readonly layout?: string;
  }> => {
    const listed: Promise<MachineView>[] = [];
    let notVisible = 0;
    const offForSession: { machineId: string; name: string }[] = [];
    const off =
      session === undefined || extras.offFor === undefined
        ? new Set<string>()
        : await extras.offFor(session).catch(() => new Set<string>());
    for (const { machine, level } of await service.listWithLevels(actor)) {
      const mine = machine.ownerId === userId;
      // Not assigned to them (accounts phase 5): not theirs to see, even a machine they paired.
      if (machine.revokedAt !== null || level.reason === 'unassigned' || (!mine && level.level === 'none')) {
        notVisible += 1;
        continue;
      }
      if (off.has(machine.id)) {
        offForSession.push({ machineId: machine.id, name: machine.name });
        continue;
      }
      const ssh = (await service.ssh?.record(machine.id)) ?? null;
      const hub = ssh === null ? hubOf?.(machine.id) : undefined;
      const run =
        ssh !== null
          ? { modes: ['tools', 'shell'] as const, noToolsBecause: null }
          : hub !== undefined
            ? hubModes(hub)
            : { modes: ['tools'] as const, noToolsBecause: null };
      const view: MachineView = {
        machineId: machine.id,
        name: machine.name,
        os: machine.os,
        arch: machine.arch,
        mine,
        connected: ssh === null ? service.isConnected(machine.id) : (service.ssh?.online(ssh) ?? false),
        workerEnabled: machine.workerEnabled,
        level: level.level,
        gpu: machine.gpu,
        lastSeenAt: machine.lastSeenAt.toISOString(),
        reachedBy: ssh !== null ? 'ssh' : hub !== undefined ? 'autohub' : 'worker',
        folder: ssh?.folder ?? null,
        modes: run.modes,
        toolsNeedFolder: ssh === null,
        noToolsBecause: run.noToolsBecause,
        ...identityOf(machine, ssh?.host ?? null, hub),
        // An SSH machine runs over SSH from here: its sandboxes do not apply.
        ...(ssh === null ? { sandboxes: machine.sandboxes } : {}),
      };
      const sshMachines = service.ssh;
      listed.push(
        !freshen || ssh === null || view.connected || sshMachines === null
          ? Promise.resolve(view)
          : sshMachines.reachability(ssh).then(({ online, reason }) => ({
              ...view,
              connected: online,
              ...(reason === null ? {} : { notConnectedBecause: reason }),
            })),
      );
    }
    const visible = await Promise.all(listed);
    const devices = extras.devices;
    if (devices === undefined || visible.length === 0) return { visible, notVisible, offForSession };
    // Each connection's machine: a new connection joins the machine it is (the same matching as the Machines page).
    await devices.reconcile(
      visible
        .filter((view) => view.mine)
        .map((view) => ({
          machineId: view.machineId,
          ownerId: userId,
          name: view.name,
          addresses: view.addresses ?? [],
          // An SSH machine's name is a label, not the hostname it reports.
          ...(view.reachedBy === 'ssh' || view.hostname === undefined ? {} : { hostname: view.hostname }),
        })),
    );
    const known = await devices.list(
      userId,
      visible.map((view) => view.machineId),
    );
    const deviceOf = new Map(known.flatMap((device) => device.routes.map((machineId) => [machineId, device] as const)));
    const withDevice = visible.map((view): MachineView => {
      const device = deviceOf.get(view.machineId);
      if (device === undefined) return view;
      const host = device.runsOn === null ? undefined : known.find((other) => other.id === device.runsOn);
      return {
        ...view,
        device: {
          id: device.id,
          name: device.name,
          kind: device.kind,
          connections: device.routes.length,
          ...(host === undefined ? {} : { runsOn: host.name }),
          ...(device.guestId === null ? {} : { guestId: device.guestId }),
          ...(device.role === null ? {} : { role: device.role }),
          ...(hardwareLine(device.hardware) === null ? {} : { hardware: hardwareLine(device.hardware) ?? '' }),
        },
      };
    });
    const nameOf = new Map(withDevice.map((view) => [view.machineId, `${view.reachedBy} (${view.machineId})`]));
    const layout = layoutText(known, (machineId) => nameOf.get(machineId) ?? machineId);
    return { visible: withDevice, notVisible, offForSession, layout };
  };
  /** A refusal for a machine turned off for this session, or null when it is not. */
  const offAnswer = (
    found: Awaited<ReturnType<typeof views>>,
    machineId: string,
  ): { readonly reason: 'refused'; readonly message: string } | null => {
    const off = found.offForSession.find((entry) => entry.machineId === machineId);
    return off === undefined ? null : { reason: 'refused', message: offForSessionMessage(off.name) };
  };
  /** list_machines: a host reached by SSH and by its AutoHUB agent is ONE machine with both roads. */
  const listed = async (session: AgentSession): Promise<Awaited<ReturnType<typeof views>>> => {
    const found = await views(session, true);
    return { ...found, visible: mergeSameHost(found.visible) };
  };
  if (commands === undefined) return { list: listed };
  /** run_on_machine: on a same-host pair (either id), SSH first, the hub when SSH cannot reach the machine. */
  const run = async (
    session: AgentSession,
    input: Parameters<NonNullable<MachinesPort['run']>>[1],
    context: Parameters<NonNullable<MachinesPort['run']>>[2],
  ): Promise<RunOnMachineAnswer> => {
    const pair = sameHostPairs((await views(session)).visible).find(
      (candidate) => candidate.ssh.machineId === input.machineId || candidate.hub.machineId === input.machineId,
    );
    if (pair === undefined) return runOn(session, input, context, false);
    try {
      return await runOn(session, { ...input, machineId: pair.ssh.machineId }, context, true);
    } catch (error) {
      if (!(error instanceof SshUnreachable)) throw error;
      return runOn(session, { ...input, machineId: pair.hub.machineId }, context, false);
    }
  };
  const runOn = async (
    session: AgentSession,
    input: Parameters<NonNullable<MachinesPort['run']>>[1],
    context: Parameters<NonNullable<MachinesPort['run']>>[2],
    hubNext: boolean,
  ): Promise<RunOnMachineAnswer> => {
    const found = await views(session);
    const offRun = offAnswer(found, input.machineId);
    if (offRun !== null) return { ok: false, ...offRun };
    const { visible } = found;
    const machine = visible.find((entry) => entry.machineId === input.machineId);
    if (machine === undefined)
      return { ok: false, reason: 'withheld', message: `machine ${input.machineId} is not one you may see` };
    // The agent took no tool call: where its SSH reaches it, the tool gates the shell and runs that.
    const noTools = (error: NoToolHostRefusal): RunOnMachineAnswer =>
      input.shell !== true && hubOf?.(input.machineId)?.routes.includes('ssh') === true
        ? { ok: false, reason: 'no_tools', message: error.message, shellReason: NO_TOOL_HOST_REASON }
        : { ok: false, reason: 'refused', message: error.message };
    // The swarm's SSH (./swarm-ssh/): a command that ssh-es, scp-s or rsync-s to another of the person's machines
    // gets a key, a config and authorized_keys entries for it alone, removed when it ends.
    const viaStdin = input.shell !== true || machine.reachedBy === 'ssh';
    const prepared =
      extras.swarm === undefined
        ? null
        : await extras.swarm
            .prepare(actor, machine, visible, input.command, {
              stdin: viaStdin,
              ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
              ...(context?.signal === undefined ? {} : { signal: context.signal }),
            })
            .catch(() => null);
    try {
      const result = await answering(() =>
        commands
          .run(
            actor,
            input.machineId,
            {
              command: input.command,
              job: input.shell === true ? 'shell' : 'tool',
              ...(input.shell === true
                ? {}
                : {
                    // Unsaid: the machine's default (./commands.ts: its sandbox, or Direct where it places none).
                    ...(machine.reachedBy === 'ssh' || input.direct === true ? { level: 'direct' as const } : {}),
                    ...(input.folder === undefined ? {} : { root: input.folder }),
                  }),
              ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
            },
            {
              ...(context?.signal === undefined ? {} : { signal: context.signal }),
              ...(context?.onOutput === undefined ? {} : { onOutput: context.onOutput }),
              ...(context?.onWaiting === undefined ? {} : { onWaiting: context.onWaiting }),
              ...(prepared === null ? {} : { wrapped: prepared.command }),
              ...(prepared?.stdin === undefined ? {} : { stdin: prepared.stdin }),
            },
          )
          .catch((error: unknown): RunOnMachineAnswer => {
            if (error instanceof NoToolHostRefusal) return noTools(error);
            // Stopped before the machine answered: said as what it is, never `failed` (a model retries a failure).
            if (error instanceof MachineCallEnded) return { ok: false, reason: error.reason, message: error.message };
            throw error;
          }),
      );
      if ('ok' in result) return result;
      if (!result.ran) return { ok: false, reason: 'failed', message: result.error ?? 'the command did not run' };
      return {
        ok: true,
        value: {
          machineName: machine.displayName ?? machine.name,
          ...(machine.hostname === undefined ? {} : { hostname: machine.hostname }),
          ...(machine.addresses === undefined || machine.addresses.length === 0
            ? {}
            : { addresses: machine.addresses }),
          reachedBy: machine.reachedBy,
          exitCode: result.exitCode,
          output: result.output,
          truncated: result.truncated,
          ms: result.ms,
          ...(prepared === null || prepared.notes.length === 0 ? {} : { sshNotes: prepared.notes }),
        },
      };
    } catch (error) {
      if (hubNext && error instanceof HttpError && SSH_UNREACHABLE.has(error.code)) throw new SshUnreachable();
      if (error instanceof HttpError || error instanceof MachineRefusal)
        return { ok: false, reason: 'refused', message: error.message };
      throw error;
    } finally {
      await prepared?.cleanup().catch(() => undefined);
    }
  };
  const files: NonNullable<MachinesPort['files']> = async (session, target, context): Promise<OpenFilesAnswer> => {
    if (target.kind === 'project') {
      const dir = (await extras.projectDir?.(session.projectId).catch(() => null)) ?? null;
      if (dir === null)
        return { ok: false, reason: 'failed', message: 'This session has no project folder on this machine.' };
      return { ok: true, host: localFileHost(dir), path: target.path };
    }
    const found = await views(session);
    const offFiles = offAnswer(found, target.machineId);
    if (offFiles !== null) return { ok: false, ...offFiles };
    const { visible } = found;
    const machine = visible.find((entry) => entry.machineId === target.machineId);
    if (machine === undefined)
      return { ok: false, reason: 'withheld', message: `machine ${target.machineId} is not one you may see` };
    const label = machine.displayName ?? machine.name;
    const ssh = (await service.ssh?.record(machine.machineId)) ?? null;
    const where = leaseRootOf(target.path, ssh?.folder ?? null);
    if ('error' in where) return { ok: false, reason: 'refused', message: where.error };
    // The shell road holds ONE lease for the whole copy (taken at its first command, ended with the copy): a lease per
    // command (2026-12-01) cost seconds a file, and one the hub closed in between failed the copy half way.
    const shellHost = (): FileHost => {
      let held: Promise<HeldShell> | null = null;
      const run = async (command: string, signal: AbortSignal): Promise<ScriptRun> => {
        held ??= commands.openShell(
          actor,
          machine.machineId,
          `copy_files: ${target.write ? 'write' : 'read'} ${target.path}`,
        );
        const answer = await (await held).run(command, { signal, timeoutMs: 120_000 });
        return { exitCode: answer.exitCode, stdout: answer.output, stderr: '', truncated: answer.truncated };
      };
      const close = async (): Promise<void> => {
        await (held === null ? undefined : (await held.catch(() => null))?.close());
      };
      return {
        ...shellFileHost(run, { label, root: where.root, close }),
        receive: bulkReceiver(run, { label, root: where.root }),
      };
    };
    try {
      if (!machine.modes.includes('tools')) {
        if (machine.modes.includes('shell') && machine.level === 'full')
          return { ok: true, host: shellHost(), path: where.path };
        return { ok: false, reason: 'refused', message: `${label} takes no tool calls, and its shell needs Full.` };
      }
      const opened = await commands.openHost(
        actor,
        machine.machineId,
        { level: 'direct', root: where.root, purpose: `copy_files: ${target.write ? 'write' : 'read'} ${target.path}` },
        context.signal,
      );
      try {
        const host = toolFileHost(callOf(opened.host), {
          label,
          platform: opened.host.hello.host.platform,
          close: () => opened.close(),
        });
        return { ok: true, host, path: where.path };
      } catch (error) {
        await opened.close();
        return { ok: false, reason: 'refused', message: error instanceof Error ? error.message : String(error) };
      }
    } catch (error) {
      if (error instanceof NoToolHostRefusal && machine.modes.includes('shell') && machine.level === 'full')
        return { ok: true, host: shellHost(), path: where.path };
      if (error instanceof HttpError || error instanceof MachineRefusal || error instanceof MachineCallEnded)
        return { ok: false, reason: 'refused', message: error.message };
      return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) };
    }
  };
  const copyDirect = async (
    session: Parameters<NonNullable<MachinesPort['copyDirect']>>[0],
    request: DirectCopyRequest,
    context: { readonly signal: AbortSignal },
  ): Promise<DirectCopyAnswer> => {
    const found = await views(session);
    const offCopy = offAnswer(found, request.toMachineId) ?? offAnswer(found, request.fromMachineId);
    if (offCopy !== null) return { ok: false, message: offCopy.message };
    const { visible } = found;
    const to = visible.find((entry) => entry.machineId === request.toMachineId);
    if (to === undefined) return { ok: false, message: 'the destination is not a machine you may see' };
    const alias = hostAliases({
      machineId: to.machineId,
      aliases: [to.machineId.toLowerCase()],
      address: null,
      port: 22,
      user: null,
      hostKeys: [],
    })[0];
    if (alias === undefined || !findMachine(visible, alias).ok)
      return { ok: false, message: 'the destination has no name ssh can use' };
    if (!request.fromPath.startsWith('/') || !request.toPath.startsWith('/'))
      return { ok: false, message: 'the straight road needs absolute paths on both machines' };
    const started = Date.now();
    const answer = await run(
      session,
      {
        machineId: request.fromMachineId,
        command: directCopyScript(alias, request.fromPath, request.toPath, request.excludes),
        ...(visible.find((entry) => entry.machineId === request.fromMachineId)?.modes.includes('tools') === true
          ? { folder: posix.dirname(request.fromPath), direct: true }
          : { shell: true }),
        timeoutMs: 600_000,
      },
      { signal: context.signal },
    );
    if (!answer.ok) return { ok: false, message: answer.message };
    const via = /via=(rsync|tar)/.exec(answer.value.output)?.[1];
    if (answer.value.exitCode !== 0 || via === undefined)
      return {
        ok: false,
        message: answer.value.output.trim().split('\n').slice(-3).join(' ').slice(0, 300) || 'it failed',
      };
    return { ok: true, how: via === 'rsync' ? 'with rsync over ssh' : 'with tar over ssh', ms: Date.now() - started };
  };
  const terminal: NonNullable<MachinesPort['terminal']> = async (
    session,
    input,
    context,
  ): Promise<RunOnMachineAnswer> => {
    const found = await views(session);
    const offTerminal = offAnswer(found, input.machineId);
    if (offTerminal !== null) return { ok: false, ...offTerminal };
    const { visible } = found;
    const machine = visible.find((entry) => entry.machineId === input.machineId);
    if (machine === undefined)
      return { ok: false, reason: 'withheld', message: `machine ${input.machineId} is not one you may see` };
    const started = Date.now();
    let output = '';
    let exited: (code: number | null) => void = () => undefined;
    const exit = new Promise<number | null>((resolve) => {
      exited = resolve;
    });
    try {
      const opened = await commands.openTerminal(
        actor,
        input.machineId,
        { cols: 160, rows: 48, ...(machine.reachedBy === 'autohub' ? { command: input.command } : {}) },
        {
          data: (chunk) => {
            output = (output + chunk).slice(-1024 * 1024);
            context.onOutput?.(chunk);
          },
          exit: (code) => {
            exited(code);
          },
        },
      );
      if (machine.reachedBy !== 'autohub') await opened.input(`${input.command}\nexit $?\n`);
      const timer = new Promise<'timeout'>((resolve) =>
        setTimeout(() => {
          resolve('timeout');
        }, input.timeoutMs),
      );
      const stopped = new Promise<'stopped'>((resolve) => {
        context.signal.addEventListener(
          'abort',
          () => {
            resolve('stopped');
          },
          { once: true },
        );
      });
      const outcome = await Promise.race([exit, timer, stopped]);
      if (outcome === 'timeout' || outcome === 'stopped') await opened.close().catch(() => null);
      if (outcome === 'stopped')
        return { ok: false, reason: 'cancelled_by_person', message: 'The person stopped this.' };
      return {
        ok: true,
        value: {
          machineName: machine.displayName ?? machine.name,
          reachedBy: machine.reachedBy,
          exitCode: outcome === 'timeout' ? null : outcome,
          output: outcome === 'timeout' ? `${output}\n(stopped after ${String(input.timeoutMs)} ms)` : output,
          truncated: output.length >= 1024 * 1024,
          ms: Date.now() - started,
          ranAs: 'shell',
        },
      };
    } catch (error) {
      if (error instanceof HttpError || error instanceof MachineRefusal)
        return { ok: false, reason: 'refused', message: error.message };
      throw error;
    }
  };
  return {
    list: listed,
    run: (session, input, context) => run(session, input, context),
    files,
    copyDirect,
    terminal,
  };
}
