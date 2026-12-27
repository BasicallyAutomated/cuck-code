/**
 * A session's swarm tools (L.23; packages/agent-runtime/src/tools/agents/swarm.ts): `list_swarm`, the work queues and
 * `run_on_swarm_machine`, over this app's swarm (./service.ts), its coordination channels (./coordination.ts) and its
 * machines (../machines). The session wiring attaches it through the seam in ../coordination/room-swarm.ts, beside the
 * `swarm` room, so a session reaches the swarm without the host's `SwarmCoordination` being handed to it.
 *
 *  - Reads and work go to whichever instance's data it is, by that instance's rules (./coordination.ts).
 *  - A command is a lease on the peer's machine row here, opened for it and ended with it (the machines module's lease,
 *    audit, kill switch and revoke). The PEER's ceiling for this app caps it (it refuses what it does not allow);
 *    this app's own ceiling for that machine row applies too. The session's own gate asked before the tool ran (the
 *    tool is `execute`), so the lease does not ask again.
 *  - Refusals come back as `{ ok: false, reason }` for the model to read; nothing here throws at the session.
 */
import { randomUUID } from 'node:crypto';
import type {
  SwarmCommandListing,
  SwarmReadingListing,
  SwarmToolPort,
  SwarmWorkListing,
} from '../../../packages/agent-runtime/src/tools/index.ts';
import type { RoomPortResult } from '../../../packages/agent-runtime/src/tools/index.ts';
import type { CmdRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import { auditTarget } from '../machines/leases.ts';
import { MachineRefusal, type Actor, type MachinesService } from '../machines/service.ts';
import type { SwarmWorkItem } from './coordination-queue.ts';
import { SwarmCallError } from './coordination-wire.ts';
import type { SwarmCoordination } from './coordination.ts';
import type { LinkHost } from './links.ts';
import { SwarmRefusal } from './peers.ts';
import type { SwarmService } from './service.ts';

export interface SwarmToolDeps {
  readonly swarm: () => SwarmService | undefined;
  readonly coordination: () => SwarmCoordination | undefined;
  readonly links: LinkHost;
  readonly machines: () => MachinesService | undefined;
  /** Who the session works for (accounts phase 5: its owner; a command on a peer is theirs, at their level). */
  readonly actor: Actor;
}

const DEFAULT_TIMEOUT_MS = 120_000;

async function guarded<T>(run: () => Promise<T>): Promise<RoomPortResult<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof SwarmCallError || error instanceof SwarmRefusal || error instanceof MachineRefusal)
      return { ok: false, reason: error.message };
    throw error;
  }
}

/**
 * The swarm tools of every session (../coordination/room-swarm.ts › SwarmToolsFor): each session's port acts as its
 * owner (accounts phase 5: a command on a peer's machine row is theirs, at their level there); a session given with no
 * owner (only the wiring's own proofs build one so) as `fallback`.
 */
export const swarmToolsFor =
  (deps: Omit<SwarmToolDeps, 'actor'>, fallback: Actor) =>
  (session: { readonly id: string; readonly name: string; readonly owner?: Actor }): SwarmToolPort =>
    swarmToolPort({ ...deps, actor: session.owner ?? fallback }, session);

/** The swarm tools' port for one session (`name`: what its holds and posts are shown as). */
export function swarmToolPort(
  deps: SwarmToolDeps,
  session: { readonly id: string; readonly name: string },
): SwarmToolPort {
  const live = (): { swarm: SwarmService; coordination: SwarmCoordination } => {
    const swarm = deps.swarm();
    const coordination = deps.coordination();
    if (swarm === undefined || coordination === undefined)
      throw new SwarmRefusal('unavailable', 'The LAN swarm is not running in this app now.');
    return { swarm, coordination };
  };
  const mine = (sessionId: string): { sessionId: string; name: string } => {
    if (sessionId !== session.id) throw new SwarmRefusal('refused', 'That is not this session.');
    return { sessionId, name: session.name };
  };
  const listing = (item: SwarmWorkItem, names: ReadonlyMap<string, string>, selfId: string): SwarmWorkListing => ({
    id: item.id,
    instanceId: item.instanceId,
    instanceName: names.get(item.instanceId) ?? item.instanceId,
    title: item.title,
    detail: item.detail,
    postedBy: item.postedBy,
    state: item.state,
    holderName: item.holderName,
    yours: item.holder === `${selfId}/${session.id}`,
    leaseExpiresAt: item.leaseExpiresAt,
    result: item.result,
  });
  const namesOf = (coordination: SwarmCoordination): Map<string, string> =>
    new Map([
      [coordination.self.instanceId, coordination.self.name],
      ...coordination.connected().map((entry) => [entry.instanceId, entry.name] as const),
    ]);

  return {
    read: (sessionId) =>
      guarded(async (): Promise<SwarmReadingListing> => {
        mine(sessionId);
        const { swarm, coordination } = live();
        const status = await swarm.status([]);
        const connected = coordination.connected();
        const byId = new Map(connected.map((entry) => [entry.instanceId, entry]));
        const ids = new Set([
          ...connected.map((entry) => entry.instanceId),
          ...status.instances.filter((instance) => instance.linked).map((instance) => instance.instanceId),
        ]);
        const instances = [...ids].map((instanceId) => {
          const seen = status.instances.find((instance) => instance.instanceId === instanceId);
          const welcome = deps.links.welcome(instanceId);
          const link = byId.get(instanceId);
          return {
            instanceId,
            name: seen?.name ?? link?.name ?? instanceId,
            connected: link !== undefined,
            uses: seen?.linked ?? false,
            machineId: seen?.machineId ?? null,
            online: seen?.online ?? false,
            ceiling: seen?.linked === true ? (welcome?.ceiling ?? null) : null,
            folders: welcome?.roots ?? [],
            lendsEngines: link?.lendsEngines ?? false,
          };
        });
        const names = namesOf(coordination);
        const work = (await coordination.listWork({ open: true })).map((item) =>
          listing(item, names, coordination.self.instanceId),
        );
        return { self: { instanceId: status.self.instanceId, name: status.self.name }, instances, work };
      }),
    postWork: (sessionId, input) =>
      guarded(async () => {
        const holder = mine(sessionId);
        const { coordination } = live();
        const item = await coordination.postWork({
          title: input.title,
          ...(input.detail === undefined ? {} : { detail: input.detail }),
          postedBy: holder.name,
        });
        return listing(item, namesOf(coordination), coordination.self.instanceId);
      }),
    takeWork: (sessionId, input) =>
      guarded(async () => {
        const { coordination } = live();
        const item = await coordination.claimWork(input.instanceId, input.itemId, mine(sessionId));
        return listing(item, namesOf(coordination), coordination.self.instanceId);
      }),
    finishWork: (sessionId, input) =>
      guarded(async () => {
        const { coordination } = live();
        const item = await coordination.completeWork(input.instanceId, input.itemId, mine(sessionId), input.result);
        return listing(item, namesOf(coordination), coordination.self.instanceId);
      }),
    giveBackWork: (sessionId, input) =>
      guarded(async () => {
        const { coordination } = live();
        const item = await coordination.releaseWork(input.instanceId, input.itemId, mine(sessionId));
        return listing(item, namesOf(coordination), coordination.self.instanceId);
      }),
    run: (sessionId, input) =>
      guarded(async (): Promise<SwarmCommandListing> => {
        mine(sessionId);
        const { swarm } = live();
        const machines = deps.machines();
        if (machines === undefined) throw new SwarmRefusal('unavailable', 'This app’s machines are not ready.');
        const link = (await swarm.status([])).instances.find(
          (instance) => instance.instanceId === input.instanceId && instance.linked,
        );
        if (link?.machineId === null || link === undefined)
          throw new SwarmRefusal('refused', 'This app does not use that instance (pair with it first).');
        const folder = input.folder ?? deps.links.welcome(input.instanceId)?.roots[0];
        if (folder === undefined) throw new SwarmRefusal('unavailable', `${link.name} has said no folders yet.`);
        const machineId = link.machineId;
        const open = (): ReturnType<MachinesService['startLease']> =>
          machines.startLease(deps.actor, {
            machineId,
            level: input.level,
            purpose: `swarm tool: ${auditTarget('cmd.run', { command: input.command }) ?? 'command'}`,
            root: folder,
            mode: 'acceptEdits',
            // The session's own gate asked before this tool ran; the lease does not ask again.
            onPermission: () => Promise.resolve('allow_once'),
          });
        let host: Awaited<ReturnType<MachinesService['startLease']>>;
        try {
          try {
            host = await open();
          } catch (error) {
            // The link was being redialled (the peer closed its socket, e.g. after a ceiling change): once it is back
            // online the lease goes through; a link that stays down ends in the refusal below.
            if (!(error instanceof MachineRefusal) || error.code !== 'offline') throw error;
            if (!(await deps.links.whenOnline(input.instanceId))) throw error;
            host = await open();
          }
        } catch (error) {
          // The peer (or this app's rules) refused the lease: the model reads why, the session goes on.
          const why = error instanceof Error ? error.message : String(error);
          throw new SwarmRefusal('refused', `${link.name} did not open a ${input.level} lease: ${why}`);
        }
        try {
          const result = await host.call({
            id: randomUUID(),
            tool: 'cmd.run',
            input: { command: input.command, timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS },
          });
          if (!result.ok) throw new SwarmRefusal('refused', result.error.message);
          const output = result.output as CmdRunOutput;
          return {
            instanceName: link.name,
            level: input.level,
            exitCode: output.exitCode,
            output: output.stdout + output.stderr,
            truncated: output.truncated,
            ms: output.durationMs,
          };
        } finally {
          await machines.endLease(host.lease.id, deps.actor, 'done').catch(() => undefined);
        }
      }),
  };
}
