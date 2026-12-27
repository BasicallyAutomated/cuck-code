/**
 * The Machines panel's mock fragment: serves the variants in src/mocks/machines.mock.ts (it holds no data itself) and
 * keeps each change, so the panel reads it back: the opt-in (off ends every lease), the ceiling (a lower one ends the
 * leases above it), rules, ending a lease, the kill
 * switch, revoke (the machine leaves the list), a pairing code and the machines (devices) the connections are. Only a
 * machine the person manages changes.
 *
 * Accounts phase 5: who each machine is assigned to starts as src/mocks/machines.mock.ts › MACHINE_HOLDERS and keeps
 * each assign and unassign. Acting as the member (`?mock=getSession:member`), the list is the engine's for someone who
 * is not an admin: only the machines assigned to them, held as assigned (`assigned`, `stockyard`; never `owner`), none
 * of an admin's controls on them (`canManage` false), the rest counted in `hidden`; who holds what is an admin's to
 * read or change (403).
 */
import type {
  ApiErrorBody,
  MachineAccessLevel,
  MachineDevice,
  MachineEntry,
  MachineHardware,
  MachineHolder,
  MachineHolders,
  MachinesData,
  machinesApi,
  WorkerGateway,
} from '../../contract/index.ts';
import { HUB_DEVICE_ID } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import {
  createMachinesMocks,
  MACHINE_DEVICE_NOT_FOUND,
  MACHINE_HOLDERS,
  MACHINE_NOT_FOUND,
  DEVICE_ID_PREFIX,
  MACHINES_ADMINS_ONLY,
  MACHINES_PERSON_NOT_FOUND,
  SSH_REPLACED_KEY,
} from '../../../mocks/machines.mock.ts';
import { MEMBER_SESSION } from '../../../mocks/auth.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** The mock's fixed values: the gateway's LAN address once workers are accepted, a machine terminal's project prefix. */
const MOCK_MACHINES = {
  gatewayUrl: 'https://10.10.1.20:47802',
  terminalProject: 'machine.',
  /** Who assigns in the mock: its one person (an admin). */
  admin: 'mock-person',
} as const;

/** The access levels, lowest first (none < sandbox < direct < full). */
const LEVEL_ORDER: readonly MachineAccessLevel[] = ['none', 'sandbox', 'direct', 'full'];

/** Hardware nothing is known of yet. */
const NO_HARDWARE: MachineHardware = {
  cpu: null,
  cores: null,
  threads: null,
  memoryGiB: null,
  gpus: [],
  storage: [],
  os: null,
  measuredAt: null,
};

/** What a measurement in the mock reads where nothing was known. */
const MEASURED = {
  cpu: 'Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz',
  cores: 4,
  threads: 8,
  memoryGiB: 16,
  storage: ['sda 120G'],
  os: 'Debian GNU/Linux 13 (trixie)',
} as const;

export const createMachinesMock: MockFeature<typeof machinesApi> = (mock) => {
  const changed = new Map<string, MachineEntry>();
  let accepting: boolean | null = null;
  /** The gateway as the person last set it (null: as the variant says). */
  const gateway = (base: WorkerGateway): WorkerGateway =>
    accepting === null || accepting === base.acceptWorkers
      ? base
      : accepting
        ? { ...base, acceptWorkers: true, running: true, url: MOCK_MACHINES.gatewayUrl }
        : { ...base, acceptWorkers: false, running: false, url: null };
  const revoked = new Set<string>();
  /** SSH machines added in this mock session (after the variant's machines). */
  const added: MachineEntry[] = [];
  /** Accounts phase 5: who each machine is assigned to (the sample's to start with). */
  const holders = new Map<string, readonly MachineHolder[]>(Object.entries(MACHINE_HOLDERS));
  /** Acting as the member (`?mock=getSession:member`): their id; null as the sample person, an admin. */
  const member = mock.scenario.names('getSession', 'member') ? MEMBER_SESSION.user.id : null;
  /** A project's working tree the mock does not hold is `not_found`, like the project itself. */
  const requireTree = (projectId: string, treeId: string): void => {
    mock.code?.requireProject(projectId);
    const trees = [...data.listProjectWorktrees.populated.trees, data.getWorktree.populated];
    if (!trees.some((tree) => tree.id === treeId)) throw new ApiFailure(data.getWorktree.error.error);
  };
  /** A machine the mock does not hold is `not_found`, ahead of any other refusal (404, as the real server answers). */
  const requireMachine = (machineId: string): void => {
    if (current(machineId) === undefined) throw new ApiFailure(MACHINE_NOT_FOUND.error);
  };
  /** A machine's holders; a machine the mock does not hold is refused, 404 as the real server answers. */
  const holdersOf = (machineId: string): MachineHolders => {
    if (member !== null) throw new ApiFailure(MACHINES_ADMINS_ONLY.error);
    if (current(machineId) === undefined) throw new ApiFailure(MACHINE_NOT_FOUND.error);
    return { machineId, holders: holders.get(machineId) ?? [] };
  };
  /**
   * The list as the member sees it: theirs only, nothing of an admin's, no machines (devices) of their own; the reason
   * they hold one is how it was assigned to them, never that they paired it (the engine's `#personal`).
   */
  const asMember = (all: MachinesData): MachinesData => {
    if (member === null) return all;
    const holdOf = (machineId: string) => holders.get(machineId)?.find((holder) => holder.userId === member);
    const held = all.machines.filter((machine) => holdOf(machine.id) !== undefined);
    return {
      machines: held.map(({ deviceId: _device, ...machine }) => ({
        ...machine,
        mine: false,
        canManage: false,
        leases: [],
        levelReason:
          machine.levelReason === 'owner'
            ? holdOf(machine.id)?.origin === 'stockyard'
              ? ('stockyard' as const)
              : ('assigned' as const)
            : machine.levelReason,
      })),
      hidden: all.hidden + all.machines.length - held.length,
      generatedAt: all.generatedAt,
      devices: [],
    };
  };
  const data = mock.data.endpoints;
  const current = (machineId: string): MachineEntry | undefined =>
    revoked.has(machineId)
      ? undefined
      : (changed.get(machineId) ??
        data.listMachines.populated.machines.find((machine) => machine.id === machineId) ??
        added.find((machine) => machine.id === machineId));
  const view = (all: MachinesData): MachinesData => ({
    ...all,
    machines: [...all.machines, ...added]
      .filter((machine) => !revoked.has(machine.id))
      .map((machine) => current(machine.id) ?? machine),
  });
  /** The machines (devices) as the person last changed them: the populated variant's until the first change. */
  let devices: readonly MachineDevice[] | null = null;
  const deviceList = (): readonly MachineDevice[] => (devices ??= data.listMachines.populated.devices ?? []);
  /** A machine the mock holds; any other id is refused, 404 as the real server answers. */
  const heldDevice = (deviceId: string): MachineDevice => {
    const device = deviceList().find((candidate) => candidate.id === deviceId);
    if (device === undefined) throw new ApiFailure(MACHINE_DEVICE_NOT_FOUND.error);
    return device;
  };
  const putDevice = (next: MachineDevice): MachineDevice => {
    devices = deviceList().map((device) => (device.id === next.id ? next : device));
    return next;
  };
  /** The machines a machine runs on, nearest first (bounded, so a loop in the data cannot hang the mock). */
  const hostChain = (deviceId: string): string[] => {
    const chain: string[] = [];
    let at = deviceList().find((device) => device.id === deviceId)?.runsOn ?? null;
    while (at !== null && chain.length < 16 && !chain.includes(at)) {
      chain.push(at);
      const host: string = at;
      at = deviceList().find((device) => device.id === host)?.runsOn ?? null;
    }
    return chain;
  };
  /** The list with its machines: each connection names the machine it is now on; a revoked one leaves its machine. */
  const withDevices = (all: MachinesData): MachinesData => {
    const list = deviceList().map((device) => ({
      ...device,
      routes: device.routes.filter((machineId) => all.machines.some((machine) => machine.id === machineId)),
    }));
    return {
      ...all,
      devices: list,
      machines: all.machines.map((machine) => {
        const owner = list.find((device) => device.routes.includes(machine.id));
        return owner === undefined ? machine : { ...machine, deviceId: owner.id };
      }),
    };
  };
  /** A change to a machine the person manages; anything else is refused with the variant's error. */
  const change = (machineId: string, refusal: ApiErrorBody, next: (m: MachineEntry) => MachineEntry): MachineEntry => {
    const machine = current(machineId);
    if (machine?.canManage !== true) throw new ApiFailure(refusal);
    const updated = next(machine);
    changed.set(machineId, updated);
    return updated;
  };
  return {
    listMachines: (_params, ctx) => {
      const variants = data.listMachines;
      return mock.query('listMachines', undefined, null, ctx, variants, (mode) =>
        asMember(mode === 'empty' ? view(variants.empty) : withDevices(view(variants.populated))),
      );
    },
    createMachinePairingCode: (_params, ctx) => {
      const variants = data.createMachinePairingCode;
      return mock.mutation('createMachinePairingCode', null, ctx, variants, () => variants.success);
    },
    updateMachine: ({ path, body }, ctx) => {
      const variants = data.updateMachine;
      return mock.mutation('updateMachine', null, ctx, variants, () =>
        change(path.machineId, variants.error.error, (machine) => {
          // The opt-in, and local mode's ceiling (L.8): the owner's level IS the ceiling, and a lower one ends at once
          // every lease above it, as the real server does.
          const enabled = body.workerEnabled ?? machine.workerEnabled;
          const ceiling = body.ceiling ?? machine.ceiling;
          const allowed = (level: MachineAccessLevel): boolean =>
            ceiling === undefined || LEVEL_ORDER.indexOf(level) <= LEVEL_ORDER.indexOf(ceiling);
          return {
            ...machine,
            workerEnabled: enabled,
            ...(ceiling === undefined ? {} : { ceiling }),
            // An SSH machine's command rules, whole, as the real server keeps them.
            ...(body.commandRules === undefined || machine.commandRules === undefined
              ? {}
              : { commandRules: { ...machine.commandRules, ...body.commandRules } }),
            // An AutoHUB agent's relay slots, where its hub takes the setting.
            ...(body.relaySlots === undefined || machine.hub?.relaySlots === undefined
              ? {}
              : { hub: { ...machine.hub, relaySlots: body.relaySlots } }),
            leases: enabled ? machine.leases.filter((lease) => allowed(lease.level)) : [],
            level: enabled ? (machine.mine ? (ceiling ?? 'full') : machine.level) : 'none',
            levelReason: enabled ? (machine.mine ? 'owner' : machine.levelReason) : 'off',
          };
        }),
      );
    },
    endMachineLease: ({ path }, ctx) => {
      const variants = data.endMachineLease;
      return mock.mutation('endMachineLease', null, ctx, variants, () =>
        change(path.machineId, variants.error.error, (machine) => ({
          ...machine,
          leases: machine.leases.filter((lease) => lease.id !== path.leaseId),
        })),
      );
    },
    killMachineLeases: ({ path }, ctx) => {
      const variants = data.killMachineLeases;
      return mock.mutation('killMachineLeases', null, ctx, variants, () => {
        const ended = current(path.machineId)?.leases.length ?? 0;
        change(path.machineId, variants.error.error, (machine) => ({ ...machine, leases: [] }));
        return { ended };
      });
    },
    revokeMachine: ({ path }, ctx) => {
      const variants = data.revokeMachine;
      return mock.mutation('revokeMachine', null, ctx, variants, () => {
        const machine = change(path.machineId, variants.error.error, (m) => ({
          ...m,
          online: false,
          workerEnabled: false,
          level: 'none',
          levelReason: 'revoked',
          leases: [],
        }));
        revoked.add(path.machineId);
        return machine;
      });
    },
    getWorkerGateway: (_params, ctx) => {
      const variants = mock.data.endpoints.getWorkerGateway;
      return mock.query('getWorkerGateway', undefined, null, ctx, variants, (mode) =>
        gateway(mode === 'empty' ? variants.empty : variants.populated),
      );
    },
    // Accept workers: kept, so the section reads it back (off stops the gateway; on runs it on the LAN card).
    updateWorkerGateway: ({ body }, ctx) => {
      const variants = mock.data.endpoints.updateWorkerGateway;
      return mock.mutation('updateWorkerGateway', null, ctx, variants, () => {
        accepting = body.acceptWorkers;
        return gateway(variants.success);
      });
    },
    // A command changes nothing the panel shows (its lease opens and ends inside the call): the variant answers it.
    runMachineCommand: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.runMachineCommand;
      return mock.mutation('runMachineCommand', null, ctx, variants, () => {
        if (current(path.machineId) === undefined) throw new ApiFailure(variants.error.error);
        return { ...variants.success, road: body.job === 'shell' ? 'ssh' : 'worker' };
      });
    },
    // A terminal over an agent's SSH (cc232): the variant answers; nothing streams in the mock backend.
    openMachineTerminal: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.openMachineTerminal;
      return mock.mutation('openMachineTerminal', null, ctx, variants, () => {
        // This machine (the one the app runs on) has a terminal of its own, with no machine entry.
        if (path.machineId !== HUB_DEVICE_ID && current(path.machineId) === undefined)
          throw new ApiFailure(MACHINE_NOT_FOUND.error);
        return {
          ...variants.success,
          projectId: `${MOCK_MACHINES.terminalProject}${path.machineId}`,
          cols: body.cols,
          rows: body.rows,
        };
      });
    },
    closeMachineTerminal: ({ path }, ctx) => {
      const variants = mock.data.endpoints.closeMachineTerminal;
      return mock.mutation('closeMachineTerminal', null, ctx, variants, () => ({
        ...variants.success,
        id: path.terminalId,
        projectId: `${MOCK_MACHINES.terminalProject}${path.machineId}`,
      }));
    },
    createSshMachineKey: (_params, ctx) => {
      const variants = data.createSshMachineKey;
      return mock.mutation('createSshMachineKey', null, ctx, variants, () => variants.success);
    },
    scanSshMachineKeys: (_params, ctx) => {
      const variants = data.scanSshMachineKeys;
      return mock.mutation('scanSshMachineKeys', null, ctx, variants, () => variants.success);
    },
    testSshMachineDraft: ({ body }, ctx) => {
      const variants = data.testSshMachineDraft;
      return mock.mutation('testSshMachineDraft', null, ctx, variants, () => ({
        ...variants.success,
        folder: body.folder,
      }));
    },
    // Adding keeps the machine (named as the person named it) so the list reads it back.
    createSshMachine: ({ body }, ctx) => {
      const variants = data.createSshMachine;
      return mock.mutation('createSshMachine', null, ctx, variants, () => {
        const base = variants.success;
        const sshView = base.ssh;
        const machine: MachineEntry = {
          ...base,
          id: `${base.id.slice(0, -2)}${String(added.length).padStart(2, '0')}`,
          name: body.name,
          ceiling: body.ceiling,
          level: body.ceiling,
          ...(sshView === undefined
            ? {}
            : {
                ssh: {
                  ...sshView,
                  host: body.host,
                  port: body.port,
                  username: body.username,
                  folder: body.folder,
                  auth: body.credential.kind,
                  publicKey: body.credential.kind === 'generated' ? sshView.publicKey : null,
                  secret:
                    body.credential.kind === 'secret'
                      ? { projectId: body.credential.projectId, name: body.credential.name }
                      : null,
                },
              }),
        };
        added.push(machine);
        return machine;
      });
    },
    updateSshMachine: ({ path, body }, ctx) => {
      const variants = data.updateSshMachine;
      return mock.mutation('updateSshMachine', null, ctx, variants, () => {
        requireMachine(path.machineId);
        return change(path.machineId, variants.error.error, (machine) =>
          machine.ssh === undefined
            ? machine
            : {
                ...machine,
                ssh: {
                  ...machine.ssh,
                  folder: body.folder ?? machine.ssh.folder,
                  state: 'reachable',
                  problem: null,
                  presentedFingerprint: null,
                  // Replace key: the key it signed in with until now waits to be removed or kept.
                  ...(body.credential === undefined
                    ? {}
                    : {
                        auth: body.credential.kind,
                        replacedKey: SSH_REPLACED_KEY,
                        publicKey: body.credential.kind === 'generated' ? machine.ssh.publicKey : null,
                      }),
                },
              },
        );
      });
    },
    testSshMachineCredential: ({ path }, ctx) => {
      const variants = data.testSshMachineCredential;
      return mock.mutation('testSshMachineCredential', null, ctx, variants, () => {
        requireMachine(path.machineId);
        if (current(path.machineId)?.mine !== true) throw new ApiFailure(variants.error.error);
        return variants.success;
      });
    },
    installSshMachineKey: ({ path }, ctx) => {
      const variants = data.installSshMachineKey;
      return mock.mutation('installSshMachineKey', null, ctx, variants, () => {
        requireMachine(path.machineId);
        if (current(path.machineId)?.mine !== true) throw new ApiFailure(variants.error.error);
        return variants.success;
      });
    },
    settleSshMachineReplacedKey: ({ path, body }, ctx) => {
      const variants = data.settleSshMachineReplacedKey;
      return mock.mutation('settleSshMachineReplacedKey', null, ctx, variants, () => {
        if ((current(path.machineId)?.ssh?.replacedKey ?? null) === null) throw new ApiFailure(variants.error.error);
        const machine = change(path.machineId, variants.error.error, (entry) =>
          entry.ssh === undefined ? entry : { ...entry, ssh: { ...entry.ssh, replacedKey: null } },
        );
        return { removed: body.action === 'remove' ? 1 : 0, machine };
      });
    },
    testSshMachine: ({ path }, ctx) => {
      const variants = data.testSshMachine;
      return mock.mutation('testSshMachine', null, ctx, variants, () => {
        const machine = current(path.machineId);
        if (machine === undefined) throw new ApiFailure(variants.error.error);
        return machine;
      });
    },
    // Working trees (src/mocks/worktrees.mock.ts): reads answer per project, tree or device; writes answer their
    // variant as it is (the store keeps no worktree state: the engine's registry is the truth).
    listProjectWorktrees: ({ path }, ctx) => {
      const variants = mock.data.endpoints.listProjectWorktrees;
      return mock.query('listProjectWorktrees', path.projectId, null, ctx, variants, (mode) => {
        mock.code?.requireProject(path.projectId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    getWorktree: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getWorktree;
      return mock.query('getWorktree', path.treeId, null, ctx, variants, (mode) => {
        requireTree(path.projectId, path.treeId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    createWorktree: ({ path }, ctx) => {
      const variants = mock.data.endpoints.createWorktree;
      return mock.mutation('createWorktree', null, ctx, variants, () => {
        mock.code?.requireProject(path.projectId);
        return variants.success;
      });
    },
    syncWorktree: ({ path }, ctx) => {
      const variants = mock.data.endpoints.syncWorktree;
      return mock.mutation('syncWorktree', null, ctx, variants, () => {
        requireTree(path.projectId, path.treeId);
        return variants.success;
      });
    },
    pushWorktree: ({ path }, ctx) => {
      const variants = mock.data.endpoints.pushWorktree;
      return mock.mutation('pushWorktree', null, ctx, variants, () => {
        requireTree(path.projectId, path.treeId);
        return variants.success;
      });
    },
    wipeWorktree: ({ path }, ctx) => {
      const variants = mock.data.endpoints.wipeWorktree;
      return mock.mutation('wipeWorktree', null, ctx, variants, () => {
        requireTree(path.projectId, path.treeId);
        return variants.success;
      });
    },
    wipeProjectWorktrees: ({ path }, ctx) => {
      const variants = mock.data.endpoints.wipeProjectWorktrees;
      return mock.mutation('wipeProjectWorktrees', null, ctx, variants, () => {
        mock.code?.requireProject(path.projectId);
        return variants.success;
      });
    },
    listDeviceWorktrees: ({ path }, ctx) => {
      const variants = mock.data.endpoints.listDeviceWorktrees;
      return mock.query('listDeviceWorktrees', path.machineId, null, ctx, variants, (mode) => {
        requireMachine(path.machineId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    wipeDeviceWorktrees: ({ path }, ctx) => {
      const variants = mock.data.endpoints.wipeDeviceWorktrees;
      return mock.mutation('wipeDeviceWorktrees', null, ctx, variants, () => {
        requireMachine(path.machineId);
        return variants.success;
      });
    },
    getWorktreeInputs: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getWorktreeInputs;
      return mock.query('getWorktreeInputs', path.projectId, null, ctx, variants, (mode) => {
        mock.code?.requireProject(path.projectId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    updateWorktreeInputs: ({ path }, ctx) => {
      const variants = mock.data.endpoints.updateWorktreeInputs;
      return mock.mutation('updateWorktreeInputs', null, ctx, variants, () => {
        mock.code?.requireProject(path.projectId);
        return variants.success;
      });
    },
    getDeviceInputSources: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getDeviceInputSources;
      return mock.query('getDeviceInputSources', path.machineId, null, ctx, variants, (mode) => {
        requireMachine(path.machineId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    setDeviceInputSource: ({ path }, ctx) => {
      const variants = mock.data.endpoints.setDeviceInputSource;
      return mock.mutation('setDeviceInputSource', null, ctx, variants, () => {
        requireMachine(path.machineId);
        mock.code?.requireProject(path.projectId);
        return variants.success;
      });
    },
    // Machines as devices: kept, so the list reads each change back (a new machine, an edit, a connection moved,
    // separated or measured). An id the mock does not hold is refused, as the real server refuses it.
    createMachineDevice: ({ body }, ctx) => {
      const variants = mock.data.endpoints.createMachineDevice;
      return mock.mutation('createMachineDevice', null, ctx, variants, () => {
        if (body.runsOn !== undefined && body.runsOn !== null) heldDevice(body.runsOn);
        const device: MachineDevice = {
          id: `${DEVICE_ID_PREFIX}${mock.newId()}`,
          name: body.name,
          kind: body.kind ?? 'unknown',
          runsOn: body.runsOn ?? null,
          guestId: body.guestId ?? null,
          role: body.role ?? null,
          hardware: null,
          routes: [],
        };
        devices = [...deviceList(), device];
        return device;
      });
    },
    updateMachineDevice: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.updateMachineDevice;
      return mock.mutation('updateMachineDevice', null, ctx, variants, () => {
        const device = heldDevice(path.deviceId);
        const runsOn = body.runsOn === undefined ? device.runsOn : body.runsOn;
        if (runsOn !== null && (runsOn === device.id || hostChain(runsOn).includes(device.id)))
          throw new ApiFailure(variants.error.error);
        if (runsOn !== null) heldDevice(runsOn);
        const hardware =
          body.hardware === undefined
            ? device.hardware
            : body.hardware === null
              ? null
              : { ...(device.hardware ?? NO_HARDWARE), ...body.hardware, measuredAt: null };
        return putDevice({
          ...device,
          name: body.name ?? device.name,
          kind: body.kind ?? device.kind,
          runsOn,
          guestId: body.guestId === undefined ? device.guestId : body.guestId,
          role: body.role === undefined ? device.role : body.role,
          hardware,
        });
      });
    },
    deleteMachineDevice: ({ path }, ctx) => {
      const variants = mock.data.endpoints.deleteMachineDevice;
      return mock.mutation('deleteMachineDevice', null, ctx, variants, () => {
        const device = heldDevice(path.deviceId);
        if (device.routes.some((machineId) => current(machineId) !== undefined))
          throw new ApiFailure(variants.error.error);
        devices = deviceList()
          .filter((other) => other.id !== device.id)
          .map((other) => (other.runsOn === device.id ? { ...other, runsOn: null } : other));
        return { id: device.id };
      });
    },
    // A move, as the server makes it: the machine it left goes when nothing else is on it and nothing was said of it.
    addMachineDeviceRoute: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.addMachineDeviceRoute;
      return mock.mutation('addMachineDeviceRoute', null, ctx, variants, () => {
        const target = heldDevice(path.deviceId);
        if (current(body.machineId) === undefined) throw new ApiFailure(MACHINE_NOT_FOUND.error);
        const from = deviceList().find((device) => device.routes.includes(body.machineId));
        devices = deviceList().map((device) =>
          device.id === target.id
            ? { ...device, routes: [...device.routes.filter((id) => id !== body.machineId), body.machineId] }
            : { ...device, routes: device.routes.filter((id) => id !== body.machineId) },
        );
        const left = from === undefined || from.id === target.id ? undefined : heldDevice(from.id);
        const bare =
          left?.routes.length === 0 &&
          left.kind === 'unknown' &&
          left.runsOn === null &&
          left.guestId === null &&
          left.role === null &&
          left.hardware === null &&
          !deviceList().some((device) => device.runsOn === left.id);
        if (bare) devices = deviceList().filter((device) => device.id !== left.id);
        return heldDevice(target.id);
      });
    },
    // Separating a connection puts it on a machine of its own, named after it (a connection not on it: not found).
    removeMachineDeviceRoute: ({ path }, ctx) => {
      const variants = mock.data.endpoints.removeMachineDeviceRoute;
      return mock.mutation('removeMachineDeviceRoute', null, ctx, variants, () => {
        const device = heldDevice(path.deviceId);
        if (!device.routes.includes(path.machineId)) throw new ApiFailure(MACHINE_NOT_FOUND.error);
        const own: MachineDevice = {
          id: `${DEVICE_ID_PREFIX}${mock.newId()}`,
          name: current(path.machineId)?.name ?? path.machineId,
          kind: 'unknown',
          runsOn: null,
          guestId: null,
          role: null,
          hardware: null,
          routes: [path.machineId],
        };
        putDevice({ ...device, routes: device.routes.filter((id) => id !== path.machineId) });
        devices = [...deviceList(), own];
        // As the server answers it: the machine the connection is on now.
        return own;
      });
    },
    // A measurement over one of its connections (the mock's numbers fill what was not known yet).
    measureMachineDevice: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.measureMachineDevice;
      return mock.mutation('measureMachineDevice', null, ctx, variants, () => {
        const device = heldDevice(path.deviceId);
        const live = device.routes.filter((machineId) => current(machineId) !== undefined);
        if (live.length === 0 || (body.machineId !== undefined && !live.includes(body.machineId)))
          throw new ApiFailure(variants.error.error);
        const known = device.hardware ?? NO_HARDWARE;
        return putDevice({
          ...device,
          hardware: {
            cpu: known.cpu ?? MEASURED.cpu,
            cores: known.cores ?? MEASURED.cores,
            threads: known.threads ?? MEASURED.threads,
            memoryGiB: known.memoryGiB ?? MEASURED.memoryGiB,
            gpus: known.gpus,
            storage: known.storage.length > 0 ? known.storage : MEASURED.storage,
            os: known.os ?? MEASURED.os,
            measuredAt: mock.iso(),
          },
        });
      });
    },
    // Accounts phase 5: who each machine is assigned to, kept (the mock's person is an admin of the app).
    listMachineHolders: ({ path }, ctx) => {
      const variants = mock.data.endpoints.listMachineHolders;
      return mock.query('listMachineHolders', path.machineId, null, ctx, variants, () => holdersOf(path.machineId));
    },
    assignMachine: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.assignMachine;
      return mock.mutation('assignMachine', body, ctx, variants, () => {
        const others = holdersOf(path.machineId).holders.filter((holder) => holder.userId !== body.userId);
        holders.set(path.machineId, [
          ...others,
          { userId: body.userId, origin: 'manual', assignedBy: MOCK_MACHINES.admin, assignedAt: mock.iso() },
        ]);
        return holdersOf(path.machineId);
      });
    },
    unassignMachine: ({ path }, ctx) => {
      const variants = mock.data.endpoints.unassignMachine;
      return mock.mutation('unassignMachine', null, ctx, variants, () => {
        const kept = holdersOf(path.machineId).holders.filter((holder) => holder.userId !== path.userId);
        holders.set(path.machineId, kept);
        return holdersOf(path.machineId);
      });
    },
    listPersonMachines: ({ path }, ctx) => {
      const variants = mock.data.endpoints.listPersonMachines;
      return mock.query('listPersonMachines', path.userId, null, ctx, variants, () => {
        if (member !== null) throw new ApiFailure(MACHINES_ADMINS_ONLY.error);
        const known =
          mock.people.get(path.userId) !== undefined ||
          [...holders.values()].some((list) => list.some((holder) => holder.userId === path.userId));
        if (!known) throw new ApiFailure(MACHINES_PERSON_NOT_FOUND.error);
        return {
          userId: path.userId,
          machines: [...holders].flatMap(([machineId, list]) => {
            const machine = current(machineId);
            const held = list.find((holder) => holder.userId === path.userId);
            return machine === undefined || held === undefined
              ? []
              : [{ machineId, name: machine.name, origin: held.origin, assignedAt: held.assignedAt }];
          }),
        };
      });
    },
    // @gen:handlers
  };
};

/** Machines's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const machinesMockFragment: MockFragment<typeof machinesApi> = {
  needs: [codeApi],
  data: createMachinesMocks,
  handlers: createMachinesMock,
};
