/**
 * The LAN swarm's mock fragment: serves src/mocks/swarm.mock.ts and keeps each change, so the view reads it back:
 * joining with MOCK_SWARM_CODE links the instance (any other code is refused), removing a link unlinks it, and a
 * peer's ceiling or removal shows in the list.
 */
import type { SwarmStatus, SwarmWorkItem, SwarmWorkView, swarmApi } from '../../contract/index.ts';
import { createSwarmMocks, MOCK_SWARM_CODE } from '../../../mocks/swarm.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** This session as the swarm sees it (the holder of work it claims) and the mock's id prefixes. */
const MOCK_SWARM_SELF = {
  holder: 'inst-laptop/person',
  holderName: 'You @ Laptop',
  machinePrefix: 'm_',
  workPrefix: 'w_',
} as const;

const normal = (code: string): string => code.toUpperCase().replace(/[\s-]/g, '');

export const createSwarmMock: MockFeature<typeof swarmApi> = (mock) => {
  const data = mock.data.endpoints;
  let status: SwarmStatus | null = null;
  const current = (mode: 'serve' | 'empty'): SwarmStatus =>
    status ?? (mode === 'empty' ? data.getSwarm.empty : data.getSwarm.populated);
  const change = (next: SwarmStatus): SwarmStatus => {
    status = next;
    return next;
  };
  // The work view keeps each change: a posted item shows, a taken one is held, a finished one leaves the open list.
  let work: SwarmWorkView | null = null;
  const currentWork = (mode: 'serve' | 'empty'): SwarmWorkView =>
    work ?? (mode === 'empty' ? data.listSwarmWork.empty : data.listSwarmWork.populated);
  const changeItem = (itemId: string, next: (item: SwarmWorkItem) => SwarmWorkItem, refuse: () => never) => {
    const before = currentWork('serve');
    const item = before.items.find((entry) => entry.id === itemId);
    if (item === undefined) return refuse();
    const changed = next(item);
    work = {
      ...before,
      items: before.items
        .map((entry) => (entry.id === itemId ? changed : entry))
        .filter((entry) => entry.state !== 'done'),
    };
    return changed;
  };
  return {
    getSwarm: (_params, ctx) => mock.query('getSwarm', undefined, null, ctx, data.getSwarm, current),
    createSwarmPairingCode: (_params, ctx) =>
      mock.mutation('createSwarmPairingCode', null, ctx, data.createSwarmPairingCode, () => {
        return data.createSwarmPairingCode.success;
      }),
    joinSwarmInstance: ({ body }, ctx) =>
      mock.mutation('joinSwarmInstance', null, ctx, data.joinSwarmInstance, () => {
        const before = current('serve');
        if (normal(body.code) !== normal(MOCK_SWARM_CODE)) throw new ApiFailure(data.joinSwarmInstance.error.error);
        if (!before.instances.some((entry) => entry.instanceId === body.instanceId))
          throw new ApiFailure(data.joinSwarmInstance.error.error);
        return change({
          ...before,
          instances: before.instances.map((entry) =>
            entry.instanceId === body.instanceId
              ? {
                  ...entry,
                  linked: true,
                  online: true,
                  machineId: `${MOCK_SWARM_SELF.machinePrefix}${entry.instanceId}`,
                }
              : entry,
          ),
        });
      }),
    removeSwarmLink: ({ path }, ctx) =>
      mock.mutation('removeSwarmLink', null, ctx, data.removeSwarmLink, () => {
        const before = current('serve');
        return change({
          ...before,
          instances: before.instances.map((entry) =>
            entry.instanceId === path.instanceId ? { ...entry, linked: false, online: false, machineId: null } : entry,
          ),
        });
      }),
    updateSwarmPeer: ({ path, body }, ctx) =>
      mock.mutation('updateSwarmPeer', null, ctx, data.updateSwarmPeer, () => {
        const before = current('serve');
        if (!before.peers.some((peer) => peer.peerId === path.peerId))
          throw new ApiFailure(data.updateSwarmPeer.error.error);
        return change({
          ...before,
          peers: before.peers.map((peer) => (peer.peerId === path.peerId ? { ...peer, ceiling: body.ceiling } : peer)),
        });
      }),
    removeSwarmPeer: ({ path }, ctx) =>
      mock.mutation('removeSwarmPeer', null, ctx, data.removeSwarmPeer, () => {
        const before = current('serve');
        return change({ ...before, peers: before.peers.filter((peer) => peer.peerId !== path.peerId) });
      }),
    getSwarmRemote: ({ path }, ctx) =>
      mock.query('getSwarmRemote', undefined, null, ctx, data.getSwarmRemote, (mode) => {
        if (!current('serve').instances.some((entry) => entry.instanceId === path.instanceId)) {
          throw new ApiFailure(data.updateSwarmPeer.error.error);
        }
        return mode === 'empty' ? data.getSwarmRemote.empty : data.getSwarmRemote.populated;
      }),
    changeSwarmRemote: ({ path }, ctx) =>
      mock.mutation('changeSwarmRemote', null, ctx, data.changeSwarmRemote, () => {
        const linked = current('serve').instances.find((entry) => entry.instanceId === path.instanceId && entry.linked);
        if (linked === undefined) throw new ApiFailure(data.changeSwarmRemote.error.error);
        return data.changeSwarmRemote.success;
      }),
    updateSwarmSettings: ({ body }, ctx) =>
      mock.mutation('updateSwarmSettings', null, ctx, data.updateSwarmSettings, () => {
        const before = current('serve');
        return change({ ...before, remoteChanges: { ...before.remoteChanges, allowed: body.allowRemoteChanges } });
      }),
    getSwarmRoom: (_params, ctx) =>
      mock.query('getSwarmRoom', undefined, null, ctx, data.getSwarmRoom, (mode) =>
        mode === 'empty' ? data.getSwarmRoom.empty : data.getSwarmRoom.populated,
      ),
    listSwarmWork: (_params, ctx) => mock.query('listSwarmWork', undefined, null, ctx, data.listSwarmWork, currentWork),
    postSwarmWork: ({ body }, ctx) =>
      mock.mutation('postSwarmWork', null, ctx, data.postSwarmWork, () => {
        const before = currentWork('serve');
        const item: SwarmWorkItem = {
          ...data.postSwarmWork.success,
          id: `${MOCK_SWARM_SELF.workPrefix}${mock.newId()}`,
          title: body.title,
          detail: body.detail ?? '',
          createdAt: mock.iso(),
        };
        work = { ...before, items: [item, ...before.items] };
        return item;
      }),
    claimSwarmWork: ({ path }, ctx) =>
      mock.mutation('claimSwarmWork', null, ctx, data.claimSwarmWork, () =>
        changeItem(
          path.itemId,
          (item) => {
            if (item.state !== 'queued') throw new ApiFailure(data.claimSwarmWork.error.error);
            return {
              ...item,
              state: 'claimed',
              holder: MOCK_SWARM_SELF.holder,
              holderName: MOCK_SWARM_SELF.holderName,
              claims: item.claims + 1,
            };
          },
          () => {
            throw new ApiFailure(data.claimSwarmWork.error.error);
          },
        ),
      ),
    completeSwarmWork: ({ path, body }, ctx) =>
      mock.mutation('completeSwarmWork', null, ctx, data.completeSwarmWork, () =>
        changeItem(
          path.itemId,
          (item) => {
            if (item.holder !== MOCK_SWARM_SELF.holder) throw new ApiFailure(data.completeSwarmWork.error.error);
            return { ...item, state: 'done', result: body.result };
          },
          () => {
            throw new ApiFailure(data.completeSwarmWork.error.error);
          },
        ),
      ),
    releaseSwarmWork: ({ path }, ctx) =>
      mock.mutation('releaseSwarmWork', null, ctx, data.releaseSwarmWork, () =>
        changeItem(
          path.itemId,
          (item) => {
            if (item.holder !== MOCK_SWARM_SELF.holder) throw new ApiFailure(data.releaseSwarmWork.error.error);
            return { ...item, state: 'queued', holder: null, holderName: null, leaseExpiresAt: null };
          },
          () => {
            throw new ApiFailure(data.releaseSwarmWork.error.error);
          },
        ),
      ),
    // @gen:handlers
  };
};

/** The swarm's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const swarmMockFragment: MockFragment<typeof swarmApi> = {
  data: createSwarmMocks,
  handlers: createSwarmMock,
};
