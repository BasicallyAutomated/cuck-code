/**
 * Stub data for the LAN swarm (L.23; GET /v1/swarm and its actions). ALL swarm mock data lives here.
 * `populated`: this app on its LAN card, one instance it uses (the studio box, online), one it only sees, and one
 * peer allowed to use this machine at Sandbox; `empty`: alone on the network.
 */
import type {
  SwarmPairingCode,
  SwarmRemoteStatus,
  SwarmRoomView,
  SwarmStatus,
  SwarmWorkItem,
  SwarmWorkView,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const minutes = (n: number) => new Date(MOCK_EPOCH_MS - n * 60_000).toISOString();

/** The code the mock accepts when joining (anything else is refused like an expired one). */
export const MOCK_SWARM_CODE = 'K7Q2-M9XD-4RTA';

const FINGERPRINT = Array.from({ length: 32 }, (_, i) => (i * 7 + 16).toString(16).toUpperCase().padStart(2, '0')).join(
  ':',
);

export const ALONE_SWARM: SwarmStatus = {
  self: { instanceId: 'inst-laptop', name: 'Laptop' },
  interface: { name: 'wlan0', address: '10.10.1.24', network: '10.10.1.0/24' },
  problem: null,
  instances: [],
  peers: [],
  remoteChanges: { allowed: false, recent: [] },
  warnings: [],
};

export const BUSY_SWARM: SwarmStatus = {
  ...ALONE_SWARM,
  instances: [
    {
      instanceId: 'inst-studio',
      name: 'Studio box',
      url: 'https://10.10.1.40:47802',
      fingerprint: FINGERPRINT,
      accepting: true,
      lastSeenAt: minutes(0.1),
      linked: true,
      machineId: 'm_studio0000000000000',
      online: true,
      problem: null,
    },
    {
      instanceId: 'inst-kitchen',
      name: 'Kitchen PC',
      url: 'https://10.10.1.52:47802',
      fingerprint: FINGERPRINT,
      accepting: true,
      lastSeenAt: minutes(0.2),
      linked: false,
      machineId: null,
      online: false,
      problem: null,
    },
  ],
  peers: [
    {
      peerId: 'peer-desktop',
      instanceId: 'inst-desktop',
      name: 'Desktop',
      ceiling: 'sandbox',
      pairedAt: minutes(60 * 24),
      lastSeenAt: minutes(1),
      online: true,
    },
  ],
  remoteChanges: {
    allowed: true,
    recent: [
      {
        id: 'c_mock_change_0001',
        from: 'Desktop',
        instanceId: 'inst-desktop',
        kind: 'ceiling',
        machine: 'Laptop',
        value: 'direct',
        outcome: 'applied',
        reason: null,
        at: minutes(5),
      },
      {
        id: 'c_mock_change_0000',
        from: 'Desktop',
        instanceId: 'inst-desktop',
        kind: 'accept-workers',
        machine: null,
        value: 'off',
        outcome: 'refused',
        reason: 'This box does not allow changes from paired instances.',
        at: minutes(90),
      },
    ],
  },
};

export const getSwarmMock = {
  populated: BUSY_SWARM,
  empty: ALONE_SWARM,
  error: apiError('unavailable', 'The app could not read the network.', 'mock-req-swarm', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<SwarmStatus>;

/** The studio box's own view of itself, as the laptop reads it over the swarm. */
export const STUDIO_REMOTE: SwarmRemoteStatus = {
  instanceId: 'inst-studio',
  name: 'Studio box',
  lan: { enabled: true, running: true, passwordSet: true, url: 'http://10.10.1.40:47800' },
  gateway: {
    acceptWorkers: true,
    running: true,
    url: 'https://10.10.1.40:47802',
    fingerprint: FINGERPRINT,
    problem: null,
    warnings: [],
  },
  machines: [],
};

export const MOCK_SWARM_PAIRING_CODE: SwarmPairingCode = { code: 'H3WP-2KZN-8FQE', expiresAt: minutes(-10) };

const CONNECTED = [{ instanceId: 'inst-studio', name: 'Studio box', lendsEngines: true }] as const;

/** The studio box's app room: a person's note and an agent's hand-off. */
export const BUSY_SWARM_ROOM: SwarmRoomView = {
  connected: CONNECTED,
  posts: [
    {
      id: 'rp-studio-1',
      instanceId: 'inst-studio',
      instanceName: 'Studio box',
      kind: 'text',
      from: 'Riley',
      author: 'person',
      text: 'The GPU is free after 6 pm.',
      resource: null,
      at: minutes(40),
    },
    {
      id: 'rp-studio-2',
      instanceId: 'inst-studio',
      instanceName: 'Studio box',
      kind: 'handoff',
      from: 'coder',
      author: 'agent',
      text: 'The Windows build is green; someone can take the installer test.',
      resource: { kind: 'machine', name: 'studio' },
      at: minutes(5),
    },
  ],
};

export const EMPTY_SWARM_ROOM: SwarmRoomView = { connected: [], posts: [] };

export const MOCK_SWARM_WORK_ITEM: SwarmWorkItem = {
  id: 'w_mock0000000000000000001',
  instanceId: 'inst-studio',
  title: 'Run the installer test on Windows',
  detail: 'The build from this morning; report the log.',
  postedBy: 'coder @ Studio box',
  postedFrom: 'inst-studio',
  state: 'queued',
  holder: null,
  holderName: null,
  leaseExpiresAt: null,
  claims: 0,
  result: null,
  createdAt: minutes(20),
};

export const BUSY_SWARM_WORK: SwarmWorkView = {
  self: ALONE_SWARM.self,
  connected: CONNECTED,
  items: [
    MOCK_SWARM_WORK_ITEM,
    {
      ...MOCK_SWARM_WORK_ITEM,
      id: 'w_mock0000000000000000002',
      instanceId: 'inst-laptop',
      title: 'Review lane auth',
      detail: '',
      postedBy: 'Riley',
      postedFrom: 'inst-laptop',
      state: 'claimed',
      holder: 'inst-studio/session-7',
      holderName: 'reviewer @ Studio box',
      leaseExpiresAt: minutes(-8),
      claims: 1,
      createdAt: minutes(55),
    },
  ],
};

export const EMPTY_SWARM_WORK: SwarmWorkView = { self: ALONE_SWARM.self, connected: [], items: [] };

export function createSwarmMocks() {
  return {
    getSwarm: getSwarmMock,
    createSwarmPairingCode: {
      success: MOCK_SWARM_PAIRING_CODE,
      error: apiError('rate_limited', 'Too many codes are waiting; use one first.', 'mock-req-swarm-code', false),
    } satisfies MockMutationVariants<SwarmPairingCode>,
    joinSwarmInstance: {
      success: BUSY_SWARM,
      error: apiError('conflict', 'That code is unknown, used or expired.', 'mock-req-swarm-join', false),
    } satisfies MockMutationVariants<SwarmStatus>,
    removeSwarmLink: {
      success: ALONE_SWARM,
      error: apiError('unavailable', 'The link could not be removed.', 'mock-req-swarm-unlink', true),
    } satisfies MockMutationVariants<SwarmStatus>,
    updateSwarmPeer: {
      success: BUSY_SWARM,
      error: apiError('not_found', 'No such peer.', 'mock-req-swarm-peer', false),
    } satisfies MockMutationVariants<SwarmStatus>,
    removeSwarmPeer: {
      success: ALONE_SWARM,
      error: apiError('not_found', 'No such peer.', 'mock-req-swarm-peer-remove', false),
    } satisfies MockMutationVariants<SwarmStatus>,
    getSwarmRemote: {
      populated: STUDIO_REMOTE,
      empty: { ...STUDIO_REMOTE, machines: [] },
      error: apiError('unavailable', 'Studio box did not answer the control read.', 'mock-req-swarm-remote', true),
      loading: { delayMs: 800 },
    } satisfies MockVariants<SwarmRemoteStatus>,
    changeSwarmRemote: {
      success: STUDIO_REMOTE,
      error: apiError(
        'conflict',
        'Studio box does not allow changes from paired instances.',
        'mock-req-swarm-change',
        false,
      ),
    } satisfies MockMutationVariants<SwarmRemoteStatus>,
    updateSwarmSettings: {
      success: BUSY_SWARM,
      error: apiError('unavailable', 'The setting could not be saved.', 'mock-req-swarm-settings', true),
    } satisfies MockMutationVariants<SwarmStatus>,
    getSwarmRoom: {
      populated: BUSY_SWARM_ROOM,
      empty: EMPTY_SWARM_ROOM,
      error: apiError('unavailable', 'The other instances could not be read.', 'mock-req-swarm-room', true),
      loading: { delayMs: 900 },
    } satisfies MockVariants<SwarmRoomView>,
    listSwarmWork: {
      populated: BUSY_SWARM_WORK,
      empty: EMPTY_SWARM_WORK,
      error: apiError('unavailable', 'The work queues could not be read.', 'mock-req-swarm-work', true),
      loading: { delayMs: 900 },
    } satisfies MockVariants<SwarmWorkView>,
    postSwarmWork: {
      success: { ...MOCK_SWARM_WORK_ITEM, instanceId: 'inst-laptop', postedFrom: 'inst-laptop', postedBy: 'You' },
      error: apiError('validation', 'A title is 1 to 200 characters.', 'mock-req-swarm-work-post', false),
    } satisfies MockMutationVariants<SwarmWorkItem>,
    claimSwarmWork: {
      success: { ...MOCK_SWARM_WORK_ITEM, state: 'claimed', holderName: 'You @ Laptop', claims: 1 },
      error: apiError('conflict', 'Another session has taken that work.', 'mock-req-swarm-work-claim', false),
    } satisfies MockMutationVariants<SwarmWorkItem>,
    completeSwarmWork: {
      success: { ...MOCK_SWARM_WORK_ITEM, state: 'done', holderName: 'You @ Laptop', claims: 1, result: 'Done.' },
      error: apiError('conflict', 'You no longer hold that work.', 'mock-req-swarm-work-done', false),
    } satisfies MockMutationVariants<SwarmWorkItem>,
    releaseSwarmWork: {
      success: MOCK_SWARM_WORK_ITEM,
      error: apiError('conflict', 'You no longer hold that work.', 'mock-req-swarm-work-release', false),
    } satisfies MockMutationVariants<SwarmWorkItem>,
    // @gen:mock-variants
  };
}
