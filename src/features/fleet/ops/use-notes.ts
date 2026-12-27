/**
 * A machine's notes as mutations (ledger A3.25): add, edit (with the revision the editor read), remove, and the
 * history of one note. Each answer updates the cached board at once; the 2 s refresh brings the rest.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { FleetData, FleetMachine, FleetMachineNote } from '../../../api/contract/index.ts';
import { useMutationErrorToast } from '../../../app/mutation-toast.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';
import { FLEET_QUERY_KEY } from '../queries.ts';

function withNote(client: QueryClient, note: FleetMachineNote): void {
  client.setQueryData<FleetData>(FLEET_QUERY_KEY, (data) =>
    data === undefined
      ? data
      : {
          ...data,
          machines: data.machines.map((machine): FleetMachine => {
            if (machine.id !== note.machineId) return machine;
            const notes = machine.notes ?? [];
            const known = notes.some((entry) => entry.id === note.id);
            return {
              ...machine,
              notes: known ? notes.map((entry) => (entry.id === note.id ? note : entry)) : [...notes, note],
            };
          }),
        },
  );
}

function replaceCard(client: QueryClient, machine: FleetMachine): void {
  client.setQueryData<FleetData>(FLEET_QUERY_KEY, (data) =>
    data === undefined
      ? data
      : { ...data, machines: data.machines.map((entry) => (entry.id === machine.id ? machine : entry)) },
  );
}

export function useNoteControls(machineId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return {
    add: useMutation({
      mutationFn: (body: string) => api.addFleetNote(machineId, { body }),
      onSuccess: (note: FleetMachineNote) => {
        withNote(client, note);
      },
      onError: toast(t('fleet.ops.notes.saveFailed')),
    }),
    edit: useMutation({
      mutationFn: (input: { readonly noteId: string; readonly body: string; readonly revision: number }) =>
        api.editFleetNote(machineId, input.noteId, { body: input.body, revision: input.revision }),
      onSuccess: (note: FleetMachineNote) => {
        withNote(client, note);
      },
      onError: toast(t('fleet.ops.notes.saveFailed')),
    }),
    remove: useMutation({
      mutationFn: (noteId: string) => api.removeFleetNote(machineId, noteId),
      onSuccess: (machine: FleetMachine) => {
        replaceCard(client, machine);
      },
      onError: toast(t('fleet.ops.notes.removeFailed')),
    }),
  };
}

export function useNoteHistory(machineId: string, noteId: string | null) {
  const { api } = useServices();
  return useQuery({
    queryKey: [...FLEET_QUERY_KEY, 'note-history', machineId, noteId],
    queryFn: ({ signal }) => api.getFleetNoteHistory(machineId, noteId ?? '', { signal }),
    enabled: noteId !== null,
  });
}
