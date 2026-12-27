/**
 * Who a machine is assigned to (accounts phase 5, 2026-12-06; this app's
 * admins only, the engine refuses anyone else): its holders (GET /v1/machines/:id/holders), assigning it to people by
 * hand and taking an assignment away. Each change answers the holders it leaves, which go straight into the cache; a
 * person's machines (Settings › People, `personMachinesQueryKey`) are read again after one. A failure is a toast.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MachineHolders } from '../../../api/contract/index.ts';
import { PERSON_MACHINES_QUERY_KEY } from '../../../app/accounts/queries.ts';
import { useServices } from '../../../app/services.ts';

export const holdersQueryKey = (machineId: string) => ['machine-holders', machineId] as const;

export function useMachineHolders(machineId: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: holdersQueryKey(machineId),
    queryFn: ({ signal }) => api.listMachineHolders(machineId, { signal }),
  });
}

export function useHolderChanges(machineId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const keep = (holders: MachineHolders) => {
    client.setQueryData(holdersQueryKey(machineId), holders);
    void client.invalidateQueries({ queryKey: PERSON_MACHINES_QUERY_KEY });
  };
  return {
    /** By hand (`manual`), one person after another; the last answer is everyone's. */
    assign: useMutation({
      mutationFn: async (userIds: readonly string[]) => {
        let holders: MachineHolders | null = null;
        for (const userId of userIds) holders = await api.assignMachine(machineId, { userId });
        return holders;
      },
      onSuccess: (holders) => {
        if (holders !== null) keep(holders);
      },
      // Some may have been assigned before the refusal: read them again.
      onError: () => client.invalidateQueries({ queryKey: holdersQueryKey(machineId) }),
    }),
    unassign: useMutation({
      mutationFn: (userId: string) => api.unassignMachine(machineId, userId),
      onSuccess: keep,
    }),
  };
}
