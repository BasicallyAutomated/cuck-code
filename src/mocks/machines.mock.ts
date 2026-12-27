/**
 * Stub data for the Machines page's paired machines: ALL of its mock data lives here, keyed by endpoint id (the `?mock=`
 * grammar picks a variant). The populated list is a person who paired two machines (a workstation, opted in, on the
 * network, with a live lease; a laptop, offline and not opted in, last connected directly), was granted Direct on a
 * colleague's build box, and holds three machines from the linked AutoHUB: vega, whose worker is connected through
 * AutoHUB (the fleet board's vega); small-pi, whose worker is not connected, so its leases go through AutoHUB one at
 * a time; and a kiosk that last connected through AutoHUB and is offline now. One more machine exists that they may
 * not see. Every route of the contract shows (`host` is the fleet board's own machine; `ssh` the NAS the add makes),
 * and `generateOlderServerMachines` is the same list from a server that predates `connection`. Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 *
 * Accounts phase 5: the AutoHUB agents come from two paired hubs (./organizations.mock.ts › MOCK_HUBS): vega and
 * STUDIO_AGENT from Home Lab (it and the kiosk in its business Home Lab Ops), small-pi from Harbor Works
 * Hub's business Harbor Works Yard. MACHINE_HOLDERS says who each machine is assigned to at the start: small-pi to the
 * member (by hand; `?mock=getSession:member` acts as them), the kiosk to Grace through Stockyard; the rest to nobody.
 */
import type {
  CodeTerminal,
  DeleteMachineDeviceResult,
  MachineDevice,
  DeviceInputSources,
  DeviceWorktrees,
  MachineEntry,
  MachineHolder,
  MachineHolders,
  MachineKillResult,
  MachinePairingCode,
  MachinesData,
  PersonMachines,
  ProjectWorktrees,
  PushWorkingTreeResult,
  RunMachineCommandResult,
  InstallSshMachineKeyResult,
  ScanSshMachineKeysResult,
  SettleSshMachineReplacedKeyResult,
  SshMachineKey,
  SshMachineTestResult,
  SyncWorkingTreeResult,
  WipeWorkingTreesAnswer,
  WorkerGateway,
  WorkingTree,
  WorktreeInputs,
} from '../api/contract/index.ts';
import { DEFAULT_DENY_PATTERNS } from '../../packages/tool-host/src/policy/commands.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MOCK_HUBS } from './organizations.mock.ts';
import { MOCK_PERSON } from './person.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';
import {
  PROJECT_WORKTREES,
  TREE_HUB_LANE,
  TREE_WORKSTATION,
  WIPE_NEEDS_CHOICE,
  WORKSTATION_WORKTREES,
  WORKTREE_INPUTS,
  DEVICE_INPUT_SOURCES,
} from './worktrees.mock.ts';

/** An id no machine of the list has: 404, as the real server answers. */
export const MACHINE_NOT_FOUND = apiError('not_found', 'No such machine.', 'mock-req-machine-not-found', false);

/** A person the mock does not hold: 404, as the real server answers. */
export const MACHINES_PERSON_NOT_FOUND = apiError('not_found', 'No such person.', 'mock-req-person-not-found', false);

const MINUTE_MS = 60_000;
/** An SSH machine's command rules (src/api/contract/machines.ts › MachineCommandRulesView): mkfs lifted, one of its own. */
const COMMAND_RULES = { builtIn: [...DEFAULT_DENY_PATTERNS], lifted: ['mkfs*'], deny: ['nmap:*'] } as const;

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

/** The signed-in person in this data set. */
export const MOCK_MACHINE_OWNER = 'user-mock-me';
/** How a device the mock makes is named (`device-<id>`). */
export const DEVICE_ID_PREFIX = 'device-';

export const WORKSTATION: MachineEntry = {
  id: 'machine-workstation',
  name: 'workstation',
  os: 'linux',
  arch: 'x64',
  toolHostVersion: '1.2.0',
  isHubHost: false,
  mine: true,
  online: true,
  workerEnabled: true,
  gpu: true,
  sandboxes: true,
  level: 'full',
  levelReason: 'owner',
  canManage: true,
  ceiling: 'full',
  leases: [
    {
      id: 'lease-api-tests',
      userId: MOCK_MACHINE_OWNER,
      mine: true,
      level: 'direct',
      purpose: 'Session · api-server',
      root: '/home/me/src/api-server',
      startedAt: at(12),
    },
    {
      id: 'lease-colleague',
      userId: 'user-colleague',
      mine: false,
      level: 'direct',
      purpose: 'Session · docs-site',
      root: '/home/me/src/docs-site',
      startedAt: at(3),
    },
  ],
  lastSeenAt: at(0),
  connection: { route: 'direct', since: at(95) },
};

export const LAPTOP: MachineEntry = {
  id: 'machine-laptop',
  name: 'laptop',
  os: 'darwin',
  arch: 'arm64',
  toolHostVersion: '1.2.0',
  isHubHost: false,
  mine: true,
  online: false,
  workerEnabled: false,
  gpu: false,
  sandboxes: false,
  level: 'none',
  levelReason: 'off',
  canManage: true,
  ceiling: 'sandbox',
  leases: [],
  lastSeenAt: at(60 * 26),
  connection: null,
  lastRoute: 'direct',
};

export const BUILD_BOX: MachineEntry = {
  id: 'machine-build-box',
  name: 'build-box',
  os: 'win32',
  arch: 'x64',
  toolHostVersion: '1.2.0',
  isHubHost: false,
  mine: false,
  online: true,
  workerEnabled: true,
  gpu: false,
  sandboxes: false,
  level: 'direct',
  levelReason: 'granted',
  canManage: false,
  ceiling: 'direct',
  leases: [],
  lastSeenAt: at(1),
  connection: { route: 'direct', since: at(60 * 5) },
};

/** Where an agent stands at its hub (accounts phase 5c): the paired hub offering it, and its business when named. */
const HUB_PLACES = {
  casa: { linkId: MOCK_HUBS.first.linkId, hubName: MOCK_HUBS.first.hubName, businessName: null },
  casaOps: {
    linkId: MOCK_HUBS.first.linkId,
    hubName: MOCK_HUBS.first.hubName,
    businessId: 'biz-home-lab-ops',
    businessName: 'Home Lab Ops',
  },
  harborYard: {
    linkId: MOCK_HUBS.second.linkId,
    hubName: MOCK_HUBS.second.hubName,
    businessId: 'biz-harbor-works-yard',
    businessName: 'Harbor Works Yard',
  },
} as const;

/** What an AutoHUB agent's entry carries (L.20): its agent id, the routes the hub offers, its notes from AutoHUB. */
const fromHub = (
  agentId: string,
  place: (typeof HUB_PLACES)[keyof typeof HUB_PLACES] = HUB_PLACES.casa,
): Pick<MachineEntry, 'hub' | 'pairedVia' | 'autohubDeviceId'> => ({
  hub: {
    agentId,
    merged: true,
    maxLevel: 'full',
    routes: ['relay', 'ssh'],
    notes: [],
    ...place,
  },
  pairedVia: 'hub',
  autohubDeviceId: agentId,
});

/** An AutoHUB agent off the network whose worker is connected THROUGH AutoHUB (the fleet board's vega). */
export const VEGA: MachineEntry = {
  id: 'vega',
  name: 'vega',
  os: 'linux',
  arch: 'x64',
  toolHostVersion: '0.1.73',
  isHubHost: false,
  mine: true,
  online: true,
  workerEnabled: true,
  gpu: true,
  sandboxes: true,
  level: 'direct',
  levelReason: 'owner',
  canManage: true,
  leases: [],
  lastSeenAt: at(0),
  ceiling: 'direct',
  ...fromHub('agent-vega'),
  connection: { route: 'hub', since: at(42) },
};

/** An AutoHUB agent whose worker is not connected: each lease reaches it through AutoHUB, one at a time. */
export const SMALL_PI: MachineEntry = {
  id: 'machine-small-pi',
  name: 'small-pi',
  os: 'linux',
  arch: 'arm64',
  toolHostVersion: '0.1.70',
  isHubHost: false,
  mine: true,
  online: true,
  workerEnabled: true,
  gpu: false,
  sandboxes: false,
  level: 'sandbox',
  levelReason: 'owner',
  canManage: true,
  leases: [],
  lastSeenAt: at(2),
  ceiling: 'sandbox',
  ...fromHub('agent-small-pi', HUB_PLACES.harborYard),
  connection: { route: 'hub-relay', since: at(60 * 3) },
};

/** An AutoHUB agent that last connected through AutoHUB and is offline now. */
export const KIOSK: MachineEntry = {
  id: 'machine-lobby-kiosk',
  name: 'lobby-kiosk',
  os: 'linux',
  arch: 'x64',
  toolHostVersion: '0.1.73',
  isHubHost: false,
  mine: true,
  online: false,
  workerEnabled: true,
  gpu: false,
  sandboxes: false,
  level: 'none',
  levelReason: 'kiosk',
  canManage: true,
  ceiling: 'sandbox',
  leases: [],
  lastSeenAt: at(60 * 7),
  ...fromHub('agent-lobby-kiosk', HUB_PLACES.casaOps),
  connection: null,
  lastRoute: 'hub',
};

/**
 * Accounts phase 5: who each machine is assigned to at the start (this app's admins hold every machine without one):
 * small-pi to the member Alan, by hand; the kiosk to Grace, through Home Lab's Stockyard. Any other: nobody.
 */
export const MACHINE_HOLDERS: Readonly<Record<string, readonly MachineHolder[]>> = {
  [SMALL_PI.id]: [{ userId: 'user-alan', origin: 'manual', assignedBy: MOCK_PERSON.id, assignedAt: at(60 * 24) }],
  [KIOSK.id]: [
    {
      userId: 'user-grace',
      origin: 'stockyard',
      assignedBy: `stockyard:${MOCK_HUBS.first.linkId}`,
      assignedAt: at(60 * 30),
    },
  ],
};

/** Who may not see the rest: what only this app's admins do with machines (accounts phase 5), refused to anyone else. */
export const MACHINES_ADMINS_ONLY = apiError(
  'forbidden',
  'Only this app’s admins assign machines to people.',
  'mock-req-machines-admins',
  false,
);

/** Made-up ed25519 key blobs (32 zero bytes, 32 bytes of 1): the scanned host key, and a "generated" public key. */
const HOST_BLOB = 'AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const GENERATED_BLOB = 'AAAAC3NzaC1lZDI1NTE5AAAAIAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB';

/** A pinned host key as the scan and the machine show it. */
export const SSH_HOST_KEY = {
  type: 'ssh-ed25519',
  fingerprint: 'SHA256:kmYcvdi2GkPeWxB6XLjrZB8JHsy2Hm8luHMFp9GMvqk',
  line: `ssh-ed25519 ${HOST_BLOB}`,
} as const;

/** The public line of a key "generated" by the mock. */
const SSH_PUBLIC_KEY = `ssh-ed25519 ${GENERATED_BLOB} cuck-ssh-machine`;

/** The key an SSH machine signed in with before its key was replaced (32 bytes of 2). */
export const SSH_REPLACED_KEY = {
  line: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIC',
  fingerprint: 'SHA256:replacedreplacedreplacedreplacedreplaced00',
} as const;

/** An SSH machine as the add answers it: a NAS reached over plain SSH, its folder `/volume1/projects`. */
export const SSH_NAS: MachineEntry = {
  id: 'ssh-2b9e4c1a-7d3f-4e8a-9b6c-0f1e2d3c4b5a',
  name: 'nas',
  os: 'linux',
  arch: 'x86_64',
  toolHostVersion: 'ssh',
  isHubHost: false,
  mine: true,
  online: true,
  workerEnabled: true,
  gpu: false,
  sandboxes: false,
  level: 'direct',
  levelReason: 'owner',
  canManage: true,
  leases: [],
  lastSeenAt: at(0),
  ceiling: 'direct',
  connection: { route: 'ssh', since: at(0) },
  commandRules: COMMAND_RULES,
  ssh: {
    host: 'nas.local',
    port: 22,
    username: 'builder',
    auth: 'generated',
    hostKey: SSH_HOST_KEY,
    publicKey: SSH_PUBLIC_KEY,
    secret: null,
    folder: '/volume1/projects',
    state: 'reachable',
    problem: null,
    presentedFingerprint: null,
    lastProbeAt: at(0),
    replacedKey: null,
  },
};

export function generateMachines(): MachinesData {
  return { machines: [WORKSTATION, LAPTOP, BUILD_BOX, VEGA, SMALL_PI, KIOSK], hidden: 1, generatedAt: at(0) };
}

/** An id no machine (device) of the list has: 404, as the real server answers. */
export const MACHINE_DEVICE_NOT_FOUND = apiError(
  'not_found',
  'No such machine.',
  'mock-req-machine-device-not-found',
  false,
);

/** vega's second connection: the same VM reached over plain SSH from this app (one machine, two ways in). */
export const VEGA_SSH: MachineEntry = {
  id: 'ssh-5e1f0a9b-3c2d-4b7e-8f6a-1d2c3b4a5f60',
  name: 'vega-ssh',
  os: 'linux',
  arch: 'x86_64',
  toolHostVersion: 'ssh',
  isHubHost: false,
  mine: true,
  online: true,
  workerEnabled: true,
  gpu: false,
  sandboxes: false,
  level: 'full',
  levelReason: 'owner',
  canManage: true,
  leases: [],
  lastSeenAt: at(5),
  ceiling: 'full',
  connection: { route: 'ssh', since: at(5) },
  commandRules: COMMAND_RULES,
  ssh: {
    host: 'vega.lan',
    port: 22,
    username: 'me',
    auth: 'generated',
    hostKey: SSH_HOST_KEY,
    publicKey: SSH_PUBLIC_KEY,
    secret: null,
    folder: '/home/me/src',
    state: 'reachable',
    problem: null,
    presentedFingerprint: null,
    lastProbeAt: at(5),
    replacedKey: null,
  },
};

/**
 * The office PC, ONE computer reached three ways (the live list's shape, 2026-11-29): its AutoHUB agent, offered by the
 * linked hub, whose worker is not connected (leases go through AutoHUB); an SSH target; and a worker paired with a
 * code that dials on the network. Each connection keeps its own ceiling, which its owner sets.
 */
export const STUDIO_AGENT: MachineEntry = {
  id: 'hub-4c1e9a7b2d6f03e85a19c7d2',
  name: 'Office PC',
  os: 'windows',
  arch: 'agent',
  toolHostVersion: 'agent',
  isHubHost: false,
  mine: true,
  online: true,
  workerEnabled: true,
  gpu: false,
  sandboxes: false,
  level: 'direct',
  levelReason: 'owner',
  canManage: true,
  leases: [],
  lastSeenAt: at(1),
  ceiling: 'direct',
  hub: {
    agentId: 'agent-studio-pc',
    merged: false,
    maxLevel: 'full',
    routes: ['relay', 'ssh'],
    notes: [],
    ...HUB_PLACES.casaOps,
  },
  pairedVia: 'lease',
  connection: { route: 'hub-relay', since: at(60 * 2) },
};

/** The office PC over plain SSH (its WSL account). */
export const STUDIO_SSH: MachineEntry = {
  id: 'ssh-9d3b7e21-4a6c-4f0e-b8d5-2c7a1e9f6b30',
  name: 'studio-wsl',
  os: 'linux',
  arch: 'x86_64',
  toolHostVersion: 'ssh',
  isHubHost: false,
  mine: true,
  online: true,
  workerEnabled: true,
  gpu: true,
  sandboxes: false,
  level: 'full',
  levelReason: 'owner',
  canManage: true,
  leases: [],
  lastSeenAt: at(0),
  ceiling: 'full',
  connection: { route: 'ssh', since: at(20) },
  commandRules: COMMAND_RULES,
  ssh: {
    host: 'studio.lan',
    port: 22,
    username: 'me',
    auth: 'generated',
    hostKey: SSH_HOST_KEY,
    publicKey: SSH_PUBLIC_KEY,
    secret: null,
    folder: '/home/me/projects',
    state: 'reachable',
    problem: null,
    presentedFingerprint: null,
    lastProbeAt: at(0),
    replacedKey: null,
  },
};

/** The office PC's worker, paired with a code; it dials this app on the network and runs no sandboxes. */
export const STUDIO_WORKER: MachineEntry = {
  id: 'm_6b2f0d8a1c4e7395b0d2',
  name: 'STUDIO-DESKTOP',
  os: 'win32',
  arch: 'x64',
  toolHostVersion: '1.5.0',
  isHubHost: false,
  mine: true,
  online: true,
  workerEnabled: true,
  gpu: true,
  sandboxes: false,
  level: 'sandbox',
  levelReason: 'owner',
  canManage: true,
  leases: [],
  lastSeenAt: at(0),
  ceiling: 'sandbox',
  pairedVia: 'code',
  connection: { route: 'direct', since: at(60) },
};

/**
 * The machines the populated list's connections are (machines as devices): metal01, a Proxmox node with no connection of
 * its own, runs two VMs (vega, reached by its AutoHUB agent AND over SSH, with a container on it; the build box); the
 * workstation, the laptop, small-pi and the kiosk are machines of their own; the office PC is one machine reached by
 * its AutoHUB agent, over SSH and by a paired worker; the office router has no connection.
 */
export const MACHINE_DEVICES: readonly MachineDevice[] = [
  {
    id: 'device-metal01',
    name: 'metal01',
    kind: 'physical',
    runsOn: null,
    guestId: null,
    role: 'Proxmox node',
    hardware: {
      cpu: 'AMD Ryzen Threadripper PRO 5975WX 32-Cores',
      cores: 32,
      threads: 64,
      memoryGiB: 256,
      gpus: ['NVIDIA GeForce RTX 3080, 10240 MiB'],
      storage: ['nvme0n1 1.9T Samsung SSD 980 PRO 2TB', 'sda 7.3T WDC WD80EFAX-68KNBN0'],
      os: 'Proxmox VE 9.1 (Debian 13)',
      measuredAt: at(60 * 3),
    },
    routes: [],
  },
  {
    id: 'device-vega',
    name: 'vega',
    kind: 'vm',
    runsOn: 'device-metal01',
    guestId: 'VM 104',
    role: 'build and test VM',
    hardware: {
      cpu: 'QEMU Virtual CPU version 2.5+',
      cores: 8,
      threads: 8,
      memoryGiB: 32,
      gpus: [],
      storage: ['vda 200G'],
      os: 'Ubuntu 24.04.3 LTS',
      measuredAt: at(30),
    },
    routes: ['vega', VEGA_SSH.id],
  },
  {
    id: 'device-ci-runner',
    name: 'ci-runner',
    kind: 'container',
    runsOn: 'device-vega',
    guestId: null,
    role: 'CI runner',
    hardware: null,
    routes: [],
  },
  {
    id: 'device-build-box',
    name: 'build-box',
    kind: 'vm',
    runsOn: 'device-metal01',
    guestId: 'VM 210',
    role: 'Windows build box',
    hardware: {
      cpu: null,
      cores: null,
      threads: 16,
      memoryGiB: 64,
      gpus: [],
      storage: [],
      os: 'Windows 11 Pro 24H2',
      measuredAt: null,
    },
    routes: [BUILD_BOX.id],
  },
  {
    id: 'device-workstation',
    name: 'workstation',
    kind: 'physical',
    runsOn: null,
    guestId: null,
    role: 'my desk machine',
    hardware: {
      cpu: 'AMD Ryzen 9 9950X 16-Core Processor',
      cores: 16,
      threads: 32,
      memoryGiB: 96,
      gpus: ['NVIDIA GeForce RTX 5090, 32607 MiB'],
      storage: ['nvme0n1 3.6T WD_BLACK SN850X 4000GB'],
      os: 'AlmaLinux 9.8',
      measuredAt: at(60 * 24),
    },
    routes: [WORKSTATION.id],
  },
  {
    id: 'device-laptop',
    name: 'laptop',
    kind: 'physical',
    runsOn: null,
    guestId: null,
    role: null,
    hardware: null,
    routes: [LAPTOP.id],
  },
  {
    id: 'device-small-pi',
    name: 'small-pi',
    kind: 'physical',
    runsOn: null,
    guestId: null,
    role: 'living-room TV',
    hardware: null,
    routes: [SMALL_PI.id],
  },
  {
    id: 'device-lobby-kiosk',
    name: 'lobby-kiosk',
    kind: 'unknown',
    runsOn: null,
    guestId: null,
    role: null,
    hardware: null,
    routes: [KIOSK.id],
  },
  {
    id: 'device-studio-pc',
    name: 'Office PC',
    kind: 'physical',
    runsOn: null,
    guestId: null,
    role: 'the office PC',
    hardware: null,
    routes: [STUDIO_AGENT.id, STUDIO_SSH.id, STUDIO_WORKER.id],
  },
  {
    id: 'device-office-router',
    name: 'office-router',
    kind: 'physical',
    runsOn: null,
    guestId: null,
    role: 'the office router',
    hardware: null,
    routes: [],
  },
];

/** The populated list as a server with machines answers it: every connection names its machine, vega has two. */
export function generateMachinesWithDevices(): MachinesData {
  const base = generateMachines();
  const deviceOf = (machineId: string): string | undefined =>
    MACHINE_DEVICES.find((device) => device.routes.includes(machineId))?.id;
  const withDevice = (entry: MachineEntry): MachineEntry => {
    const deviceId = deviceOf(entry.id);
    return deviceId === undefined ? entry : { ...entry, deviceId };
  };
  return {
    ...base,
    machines: [...base.machines, VEGA_SSH, STUDIO_AGENT, STUDIO_SSH, STUDIO_WORKER].map(withDevice),
    devices: MACHINE_DEVICES,
  };
}

/** The same list from a server older than `connection` (worker tunnel contract § 11.1): the page reads `online`. */
export function generateOlderServerMachines(): MachinesData {
  const older = generateMachines();
  return {
    ...older,
    machines: older.machines.map(({ connection: _connection, lastRoute: _lastRoute, ...entry }) => entry),
  };
}

/** The worker gateway's states (L.18): on (with the no-password warning of an open LAN page), off, no network. */
export const WORKER_GATEWAY_MOCK = {
  on: {
    acceptWorkers: true,
    running: true,
    url: 'https://10.10.1.20:47802',
    fingerprint: '3F:A9:12:7C:44:0B:E1:9D:5A:76:C2:08:B3:6E:F1:29:94:D0:4A:1B:7F:E6:58:23:C9:0D:B4:61:2E:8A:F7:15',
    problem: null,
    warnings: ['no-password'],
  },
  off: {
    acceptWorkers: false,
    running: false,
    url: null,
    fingerprint: '3F:A9:12:7C:44:0B:E1:9D:5A:76:C2:08:B3:6E:F1:29:94:D0:4A:1B:7F:E6:58:23:C9:0D:B4:61:2E:8A:F7:15',
    problem: null,
    warnings: [],
  },
  noNetwork: {
    acceptWorkers: true,
    running: false,
    url: null,
    fingerprint: '3F:A9:12:7C:44:0B:E1:9D:5A:76:C2:08:B3:6E:F1:29:94:D0:4A:1B:7F:E6:58:23:C9:0D:B4:61:2E:8A:F7:15',
    problem: 'no-network',
    warnings: [],
  },
} as const satisfies Record<string, WorkerGateway>;

/** A terminal over an agent's SSH as the mock answers it (cc232). */
const TERMINAL_MOCK: CodeTerminal = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  projectId: 'machine.hub-0f1e2d3c4b5a69788796a5b4',
  shell: '',
  cols: 80,
  rows: 24,
  status: 'open',
  exitCode: null,
  createdAt: '2026-11-18T09:00:00.000Z',
};

export function createMachinesMocks() {
  return {
    listMachines: {
      populated: generateMachinesWithDevices(),
      // Nothing paired yet, and nothing shared with this person.
      empty: { machines: [], hidden: 0, generatedAt: at(0) },
      error: apiError('unavailable', 'Machines are temporarily unavailable.', 'mock-req-list-machines', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<MachinesData>,
    createMachinePairingCode: {
      success: { code: 'K7Q2M9XD', expiresAt: at(-10) },
      error: apiError(
        'rate_limited',
        'Five pairing codes are waiting already; use one first.',
        'mock-req-pairing-code',
        false,
      ),
    } satisfies MockMutationVariants<MachinePairingCode>,
    updateMachine: {
      success: WORKSTATION,
      error: apiError(
        'forbidden',
        'Only the machine’s owner or a server admin may change it.',
        'mock-req-update',
        false,
      ),
    } satisfies MockMutationVariants<MachineEntry>,
    endMachineLease: {
      success: WORKSTATION,
      error: apiError('forbidden', 'Only its holder, the owner or a server admin ends a lease.', 'mock-req-end', false),
    } satisfies MockMutationVariants<MachineEntry>,
    killMachineLeases: {
      success: { ended: 2 },
      error: apiError('forbidden', 'Only the machine’s owner or a server admin may change it.', 'mock-req-kill', false),
    } satisfies MockMutationVariants<MachineKillResult>,
    revokeMachine: {
      success: LAPTOP,
      error: apiError(
        'forbidden',
        'Only the machine’s owner or a server admin may change it.',
        'mock-req-revoke',
        false,
      ),
    } satisfies MockMutationVariants<MachineEntry>,
    // The worker gateway (L.18): accepting, on the LAN card, with its certificate's fingerprint; and turned off.
    getWorkerGateway: {
      populated: WORKER_GATEWAY_MOCK.on,
      empty: WORKER_GATEWAY_MOCK.off,
      error: apiError('unavailable', 'The worker gateway could not be read.', 'mock-req-get-worker-gateway', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<WorkerGateway>,
    updateWorkerGateway: {
      success: WORKER_GATEWAY_MOCK.on,
      error: apiError('validation', 'Name acceptWorkers.', 'mock-req-update-worker-gateway', false),
    } satisfies MockMutationVariants<WorkerGateway>,
    runMachineCommand: {
      success: {
        road: 'ssh',
        leaseId: '7f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f',
        ran: true,
        exitCode: 0,
        output: 'active\n',
        truncated: false,
        ms: 412,
        error: null,
      },
      error: apiError(
        'forbidden',
        'A shell needs Full; you may use this machine up to sandbox.',
        'mock-req-run-machine-command',
        false,
      ),
    } satisfies MockMutationVariants<RunMachineCommandResult>,
    openMachineTerminal: {
      success: TERMINAL_MOCK,
      error: apiError(
        'unavailable',
        'This AutoHUB does not open interactive terminals yet.',
        'mock-req-open-machine-terminal',
        false,
      ),
    } satisfies MockMutationVariants<CodeTerminal>,
    closeMachineTerminal: {
      success: { ...TERMINAL_MOCK, status: 'exited', exitCode: 0 },
      error: apiError('not_found', 'The terminal was not found.', 'mock-req-close-machine-terminal', false),
    } satisfies MockMutationVariants<CodeTerminal>,
    createSshMachineKey: {
      success: { keyId: '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d', publicKey: SSH_PUBLIC_KEY },
      error: apiError('unavailable', 'A key could not be made just now.', 'mock-req-ssh-key', true),
    } satisfies MockMutationVariants<SshMachineKey>,
    scanSshMachineKeys: {
      success: { keys: [SSH_HOST_KEY] },
      error: apiError('validation', 'Not a host and port.', 'mock-req-ssh-scan', false),
    } satisfies MockMutationVariants<ScanSshMachineKeysResult>,
    testSshMachineDraft: {
      success: {
        ok: true,
        problem: null,
        presentedFingerprint: null,
        user: 'builder',
        system: 'Linux x86_64',
        git: 'git version 2.47.1',
        folder: '/volume1/projects',
      },
      error: apiError('validation', 'The host key is not one we can pin.', 'mock-req-ssh-test', false),
    } satisfies MockMutationVariants<SshMachineTestResult>,
    createSshMachine: {
      success: SSH_NAS,
      error: apiError(
        'ssh_auth_failed',
        'The machine refused the key: put its public half in the account’s authorized_keys.',
        'mock-req-ssh-create',
        false,
      ),
    } satisfies MockMutationVariants<MachineEntry>,
    updateSshMachine: {
      success: SSH_NAS,
      error: apiError(
        'ssh_unreachable',
        'The machine could not be reached at that host and port.',
        'mock-req-ssh-update',
        false,
      ),
    } satisfies MockMutationVariants<MachineEntry>,
    testSshMachine: {
      success: SSH_NAS,
      error: apiError('not_found', 'No such machine.', 'mock-req-ssh-retest', false),
    } satisfies MockMutationVariants<MachineEntry>,
    testSshMachineCredential: {
      success: {
        ok: true,
        problem: null,
        presentedFingerprint: null,
        user: 'builder',
        system: 'Linux x86_64',
        git: 'git version 2.47.1',
        folder: '/volume1/projects',
      },
      error: apiError('forbidden', 'Only the machine’s owner may replace its key.', 'mock-req-ssh-key-test', false),
    } satisfies MockMutationVariants<SshMachineTestResult>,
    installSshMachineKey: {
      success: {
        publicKey: `ssh-ed25519 ${GENERATED_BLOB}`,
        fingerprint: 'SHA256:generatedgeneratedgeneratedgeneratedgenera0',
        added: true,
      },
      error: apiError(
        'ssh_auth_failed',
        'The machine refused the key: put its public half in the account’s authorized_keys.',
        'mock-req-ssh-key-install',
        false,
      ),
    } satisfies MockMutationVariants<InstallSshMachineKeyResult>,
    settleSshMachineReplacedKey: {
      success: { removed: 1, machine: SSH_NAS },
      error: apiError('validation', 'No replaced key is waiting on this machine.', 'mock-req-ssh-key-settle', false),
    } satisfies MockMutationVariants<SettleSshMachineReplacedKeyResult>,
    listProjectWorktrees: {
      populated: PROJECT_WORKTREES,
      empty: { ...PROJECT_WORKTREES, trees: [] },
      error: apiError('unavailable', 'The working trees can’t be listed right now.', 'mock-req-list-worktrees', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ProjectWorktrees>,
    getWorktree: {
      populated: TREE_WORKSTATION,
      empty: TREE_HUB_LANE,
      error: apiError('not_found', 'No such working tree.', 'mock-req-get-worktree', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<WorkingTree>,
    createWorktree: {
      success: { ...TREE_WORKSTATION, id: 'tree-workstation-new', dirtyFiles: 0, ahead: 0, status: 'active' },
      error: apiError('unavailable', 'That device is not connected.', 'mock-req-create-worktree', false),
    } satisfies MockMutationVariants<WorkingTree>,
    syncWorktree: {
      success: { tree: TREE_WORKSTATION, fetched: 2, fastForwarded: false, held: 'dirty' },
      error: apiError('unavailable', 'That device is not connected.', 'mock-req-sync-worktree', false),
    } satisfies MockMutationVariants<SyncWorkingTreeResult>,
    pushWorktree: {
      success: { tree: TREE_HUB_LANE, branch: TREE_HUB_LANE.branch, head: 'b'.repeat(40), commits: 2 },
      error: apiError(
        'validation',
        'A commit’s first line is not a Conventional Commit.',
        'mock-req-push-worktree',
        false,
      ),
    } satisfies MockMutationVariants<PushWorkingTreeResult>,
    wipeWorktree: {
      success: WIPE_NEEDS_CHOICE,
      error: apiError('forbidden', 'You may not wipe that tree.', 'mock-req-wipe-worktree', false),
    } satisfies MockMutationVariants<WipeWorkingTreesAnswer>,
    wipeProjectWorktrees: {
      success: { ...WIPE_NEEDS_CHOICE, scope: 'project' },
      error: apiError('forbidden', 'You may not wipe this project’s trees.', 'mock-req-wipe-project-trees', false),
    } satisfies MockMutationVariants<WipeWorkingTreesAnswer>,
    listDeviceWorktrees: {
      populated: WORKSTATION_WORKTREES,
      empty: { ...WORKSTATION_WORKTREES, trees: [], hidden: 0 },
      error: MACHINE_NOT_FOUND,
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<DeviceWorktrees>,
    wipeDeviceWorktrees: {
      success: { ...WIPE_NEEDS_CHOICE, scope: 'device' },
      error: apiError(
        'forbidden',
        'Only the machine’s owner can wipe all of its trees.',
        'mock-req-wipe-device-trees',
        false,
      ),
    } satisfies MockMutationVariants<WipeWorkingTreesAnswer>,
    getWorktreeInputs: {
      populated: WORKTREE_INPUTS,
      empty: { ...WORKTREE_INPUTS, paths: [] },
      error: apiError('unavailable', 'The local inputs can’t be read right now.', 'mock-req-worktree-inputs', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<WorktreeInputs>,
    updateWorktreeInputs: {
      success: WORKTREE_INPUTS,
      error: apiError(
        'validation',
        'An input path must stay inside the repository.',
        'mock-req-worktree-inputs-set',
        false,
      ),
    } satisfies MockMutationVariants<WorktreeInputs>,
    getDeviceInputSources: {
      populated: DEVICE_INPUT_SOURCES,
      empty: { ...DEVICE_INPUT_SOURCES, sources: [] },
      error: apiError('not_found', 'No such machine.', 'mock-req-device-input-sources', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<DeviceInputSources>,
    setDeviceInputSource: {
      success: DEVICE_INPUT_SOURCES,
      error: apiError(
        'validation',
        'That folder holds credentials (.ssh): it can’t be a source.',
        'mock-req-device-input-sources-set',
        false,
      ),
    } satisfies MockMutationVariants<DeviceInputSources>,
    createMachineDevice: {
      success: {
        id: 'device-studio',
        name: 'studio',
        kind: 'physical',
        runsOn: null,
        guestId: null,
        role: null,
        hardware: null,
        routes: [],
      },
      error: apiError(
        'validation',
        'A machine with that name already exists.',
        'mock-req-create-machine-device',
        false,
      ),
    } satisfies MockMutationVariants<MachineDevice>,
    updateMachineDevice: {
      success: {
        id: 'device-studio',
        name: 'studio',
        kind: 'physical',
        runsOn: null,
        guestId: null,
        role: null,
        hardware: null,
        routes: [],
      },
      error: apiError('validation', 'A machine cannot run on itself.', 'mock-req-update-machine-device', false),
    } satisfies MockMutationVariants<MachineDevice>,
    deleteMachineDevice: {
      success: { id: 'machines-delete-machine-device-1' },
      error: apiError(
        'validation',
        'Only a machine with no connection can be removed.',
        'mock-req-delete-machine-device',
        false,
      ),
    } satisfies MockMutationVariants<DeleteMachineDeviceResult>,
    addMachineDeviceRoute: {
      success: {
        id: 'device-studio',
        name: 'studio',
        kind: 'physical',
        runsOn: null,
        guestId: null,
        role: null,
        hardware: null,
        routes: [],
      },
      error: apiError(
        'validation',
        'That connection is not one you may move.',
        'mock-req-add-machine-device-route',
        false,
      ),
    } satisfies MockMutationVariants<MachineDevice>,
    removeMachineDeviceRoute: {
      success: {
        id: 'device-studio',
        name: 'studio',
        kind: 'physical',
        runsOn: null,
        guestId: null,
        role: null,
        hardware: null,
        routes: [],
      },
      error: apiError(
        'validation',
        'That connection is not on this machine.',
        'mock-req-remove-machine-device-route',
        false,
      ),
    } satisfies MockMutationVariants<MachineDevice>,
    measureMachineDevice: {
      success: {
        id: 'device-studio',
        name: 'studio',
        kind: 'physical',
        runsOn: null,
        guestId: null,
        role: null,
        hardware: null,
        routes: [],
      },
      error: apiError(
        'validation',
        'No connection of this machine takes a shell now.',
        'mock-req-measure-machine-device',
        false,
      ),
    } satisfies MockMutationVariants<MachineDevice>,
    // Accounts phase 5: the people a machine is assigned to, and a person's machines (this app's admins only).
    listMachineHolders: {
      populated: { machineId: 'm_6b2f0d8a1c4e7395b0d2', holders: [] },
      empty: { machineId: 'm_6b2f0d8a1c4e7395b0d2', holders: [] },
      error: apiError('forbidden', 'Only this app’s admins assign machines to people.', 'mock-req-holders', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<MachineHolders>,
    assignMachine: {
      success: { machineId: 'm_6b2f0d8a1c4e7395b0d2', holders: [] },
      error: apiError('not_found', 'No such person.', 'mock-req-assign-machine', false),
    } satisfies MockMutationVariants<MachineHolders>,
    unassignMachine: {
      success: { machineId: 'm_6b2f0d8a1c4e7395b0d2', holders: [] },
      error: apiError('not_found', 'No such machine.', 'mock-req-unassign-machine', false),
    } satisfies MockMutationVariants<MachineHolders>,
    listPersonMachines: {
      populated: { userId: 'mock-person', machines: [] },
      empty: { userId: 'mock-person', machines: [] },
      error: apiError(
        'forbidden',
        'Only this app’s admins assign machines to people.',
        'mock-req-person-machines',
        false,
      ),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<PersonMachines>,
    // @gen:mock-variants
  };
}
