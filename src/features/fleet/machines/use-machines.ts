/**
 * The Machines panel's server state (A3.7): one TanStack query over GET /v1/machines and the owner's controls as
 * mutations. A change answers the machine as it is now, which replaces its entry in the cached list at once; revoke
 * and the kill switch refetch. A failure shows the standard toast (src/app/mutation-toast.ts).
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  CreateMachineDeviceRequest,
  CreateSshMachineRequest,
  MachineAccessLevel,
  MachineCommandRules,
  UpdateMachineDeviceRequest,
  MachineEntry,
  MachinesData,
  RunMachineCommandRequest,
  ScanSshMachineKeysRequest,
  SshMachineCredential,
  SshMachineDraft,
  SshMachineProblem,
  UpdateSshMachineRequest,
} from '../../../api/contract/index.ts';
import { useMutationErrorToast } from '../../../app/mutation-toast.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';

import { MACHINES_QUERY_KEY, machinesQuery } from '../queries.ts';

export { MACHINES_QUERY_KEY, MACHINES_REFRESH_MS, machinesQuery } from '../queries.ts';

export function useMachines() {
  const { api } = useServices();
  return useQuery(machinesQuery(api));
}

function replaceEntry(client: QueryClient, machine: MachineEntry): void {
  client.setQueryData<MachinesData>(MACHINES_QUERY_KEY, (data) =>
    data === undefined
      ? data
      : { ...data, machines: data.machines.map((entry) => (entry.id === machine.id ? machine : entry)) },
  );
}

export function usePairingCode() {
  const { api } = useServices();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: () => api.createMachinePairingCode(),
    onError: toast(t('machines.pair.failed')),
  });
}

/** The controls of one machine (the server allows each to its owner or a server admin; ending a lease to its holder too). */
export function useMachineControls(machineId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  const onSuccess = (machine: MachineEntry) => {
    replaceEntry(client, machine);
  };
  const refetch = () => client.invalidateQueries({ queryKey: MACHINES_QUERY_KEY });
  return {
    optIn: useMutation({
      mutationFn: (workerEnabled: boolean) => api.updateMachine(machineId, { workerEnabled }),
      onSuccess,
      onError: toast(t('machines.optIn.failed')),
    }),
    /** Local mode (L.8): the machine's ceiling; lowering it ends at once every lease above it. */
    setCeiling: useMutation({
      mutationFn: (ceiling: MachineAccessLevel) => api.updateMachine(machineId, { ceiling }),
      onSuccess,
      onError: toast(t('machines.ceiling.failed')),
    }),
    /** An AutoHUB agent's relay slots (how many commands go through AutoHUB to it at once), kept by the hub. */
    setRelaySlots: useMutation({
      mutationFn: (relaySlots: number) => api.updateMachine(machineId, { relaySlots }),
      onSuccess,
      onError: toast(t('machines.relaySlots.failed')),
    }),
    /** An SSH machine's command rules, whole: the built-in patterns off on it, and its own. */
    setCommandRules: useMutation({
      mutationFn: (commandRules: MachineCommandRules) => api.updateMachine(machineId, { commandRules }),
      onSuccess,
      onError: toast(t('machines.commandRules.failed')),
    }),
    endLease: useMutation({
      mutationFn: (leaseId: string) => api.endMachineLease(machineId, leaseId),
      onSuccess,
      onError: toast(t('machines.leases.failed')),
    }),
    kill: useMutation({
      mutationFn: () => api.killMachineLeases(machineId),
      onSuccess: refetch,
      onError: toast(t('machines.kill.failed')),
    }),
    revoke: useMutation({
      mutationFn: () => api.revokeMachine(machineId),
      onSuccess: refetch,
      onError: toast(t('machines.revoke.failed')),
    }),
  };
}

/** L.20: one command on a machine; its lease opens and ends inside the call, so the list refetches after it. */
export function useRunCommand(machineId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: (body: RunMachineCommandRequest) => api.runMachineCommand(machineId, body),
    onSettled: () => client.invalidateQueries({ queryKey: MACHINES_QUERY_KEY }),
    onError: toast(t('machines.command.failed')),
  });
}

/** cc232: an interactive terminal over an AutoHUB agent's SSH (a Full lease of its own); closing it ends the lease. */
export function useMachineTerminal(machineId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  const open = useMutation({
    mutationFn: (size: { readonly cols: number; readonly rows: number }) => api.openMachineTerminal(machineId, size),
    onSettled: () => client.invalidateQueries({ queryKey: MACHINES_QUERY_KEY }),
    onError: toast(t('machines.terminal.failed')),
  });
  return {
    api,
    open,
    close: (terminalId: string) =>
      api
        .closeMachineTerminal(machineId, terminalId)
        .finally(() => client.invalidateQueries({ queryKey: MACHINES_QUERY_KEY })),
  };
}

/** SSH machines: making a key, reading host keys, testing a draft and adding it (the list refetches after an add). */
export function useAddSshMachine() {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return {
    generate: useMutation({
      mutationFn: () => api.createSshMachineKey(),
      onError: toast(t('machines.ssh.add.failed')),
    }),
    scan: useMutation({
      mutationFn: (body: ScanSshMachineKeysRequest) => api.scanSshMachineKeys(body),
      onError: toast(t('machines.ssh.add.failed')),
    }),
    test: useMutation({
      mutationFn: (body: SshMachineDraft) => api.testSshMachineDraft(body),
      onError: toast(t('machines.ssh.add.testFailed')),
    }),
    create: useMutation({
      mutationFn: (body: CreateSshMachineRequest) => api.createSshMachine(body),
      onSuccess: () => client.invalidateQueries({ queryKey: MACHINES_QUERY_KEY }),
      onError: toast(t('machines.ssh.add.failed')),
    }),
  };
}

/** Whether a change of an SSH machine failed because its folder is not there (`ssh_no_folder`). */
export function sshFolderMissing(error: unknown): boolean {
  return toApiErrorBody(error).code === 'ssh_no_folder';
}

/** A saved SSH machine's own controls: test it again, and pin a new host key after a change the person checked. */
export function useSshMachineControls(machineId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  const onSuccess = (machine: MachineEntry) => {
    replaceEntry(client, machine);
  };
  return {
    retest: useMutation({
      mutationFn: () => api.testSshMachine(machineId),
      onSuccess,
      onError: toast(t('machines.ssh.testFailed')),
    }),
    update: useMutation({
      mutationFn: (body: UpdateSshMachineRequest) => api.updateSshMachine(machineId, body),
      onSuccess,
      // A re-pin that found the folder gone is answered by the card's folder dialog (SshDetails), not a toast.
      onError: (error: unknown, body: UpdateSshMachineRequest) => {
        if (body.hostKey !== undefined && sshFolderMissing(error)) return;
        toast(t('machines.ssh.repinFailed'))(error);
      },
    }),
  };
}

/**
 * Machines as devices (2026-11-28): what a machine is, what it runs on, its hardware, and which connections are
 * the same machine. Each change answers the machine; the list is read again so every connection's card follows.
 */
export function useMachineDevices() {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  const refetch = () => client.invalidateQueries({ queryKey: MACHINES_QUERY_KEY });
  return {
    create: useMutation({
      mutationFn: (body: CreateMachineDeviceRequest) => api.createMachineDevice(body),
      onSuccess: refetch,
      onError: toast(t('machines.device.saveFailed')),
    }),
    update: useMutation({
      mutationFn: ({ deviceId, body }: { readonly deviceId: string; readonly body: UpdateMachineDeviceRequest }) =>
        api.updateMachineDevice(deviceId, body),
      onSuccess: refetch,
      onError: toast(t('machines.device.saveFailed')),
    }),
    remove: useMutation({
      mutationFn: (deviceId: string) => api.deleteMachineDevice(deviceId),
      onSuccess: refetch,
      onError: toast(t('machines.device.removeFailed')),
    }),
    join: useMutation({
      mutationFn: ({ deviceId, machineId }: { readonly deviceId: string; readonly machineId: string }) =>
        api.addMachineDeviceRoute(deviceId, { machineId }),
      onSuccess: refetch,
      onError: toast(t('machines.device.moveFailed')),
    }),
    separate: useMutation({
      mutationFn: ({ deviceId, machineId }: { readonly deviceId: string; readonly machineId: string }) =>
        api.removeMachineDeviceRoute(deviceId, machineId),
      onSuccess: refetch,
      onError: toast(t('machines.device.moveFailed')),
    }),
    measure: useMutation({
      mutationFn: (deviceId: string) => api.measureMachineDevice(deviceId, {}),
      onSuccess: refetch,
      onError: toast(t('machines.device.measureFailed')),
    }),
  };
}

/** The probe's problem a failed SSH change answered (`ssh_<problem>`), or null for any other failure. */
export function sshProblemOf(error: unknown): SshMachineProblem | null {
  const code = toApiErrorBody(error).code;
  return code.startsWith('ssh_') ? (code.slice('ssh_'.length) as SshMachineProblem) : null;
}

/**
 * Replace key (2026-11-30), the machine's owner's: try another credential, add its public line to
 * authorized_keys over the current connection, switch to it (tested again; a failed test keeps the old one and is
 * answered by the dialog, not a toast), then remove the replaced key's line or keep it.
 */
export function useSshKeyReplacement(machineId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return {
    test: useMutation({
      mutationFn: (credential: SshMachineCredential) => api.testSshMachineCredential(machineId, { credential }),
      onError: toast(t('machines.ssh.replace.testFailed')),
    }),
    install: useMutation({
      mutationFn: (credential: SshMachineCredential) => api.installSshMachineKey(machineId, { credential }),
      onError: (error: unknown) => {
        if (sshProblemOf(error) === null) toast(t('machines.ssh.replace.installFailed'))(error);
      },
    }),
    replace: useMutation({
      mutationFn: (credential: SshMachineCredential) => api.updateSshMachine(machineId, { credential }),
      onSuccess: (machine: MachineEntry) => {
        replaceEntry(client, machine);
      },
      onError: (error: unknown) => {
        if (sshProblemOf(error) === null) toast(t('machines.ssh.replace.switchError'))(error);
      },
    }),
    settle: useMutation({
      mutationFn: (action: 'remove' | 'keep') => api.settleSshMachineReplacedKey(machineId, { action }),
      onSuccess: (result) => {
        replaceEntry(client, result.machine);
      },
      onError: toast(t('machines.ssh.replace.old.failed')),
    }),
  };
}
