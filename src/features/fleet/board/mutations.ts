/**
 * The board's controls as mutations (ledger A3.11): change a reservation, a schedule, pause admissions, stop a job.
 * Each answers the changed machine, which replaces that card in the cached board at once; the 2 s refresh then
 * brings the rest. A failure shows the standard toast (src/app/mutation-toast.ts).
 */
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { FleetData, FleetMachine, FleetReservation, FleetSchedule } from '../../../api/contract/index.ts';
import { useMutationErrorToast } from '../../../app/mutation-toast.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';
import { FLEET_QUERY_KEY } from '../queries.ts';

function replaceCard(client: QueryClient, machine: FleetMachine): void {
  client.setQueryData<FleetData>(FLEET_QUERY_KEY, (data) =>
    data === undefined
      ? data
      : { ...data, machines: data.machines.map((entry) => (entry.id === machine.id ? machine : entry)) },
  );
}

export function useBoardControls(machineId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  const onSuccess = (machine: FleetMachine) => {
    replaceCard(client, machine);
  };
  return {
    reservation: useMutation({
      mutationFn: (reservation: FleetReservation | null) => api.setFleetReservation(machineId, { reservation }),
      onSuccess,
      onError: toast(t('fleet.board.reservation.saveFailed')),
    }),
    schedule: useMutation({
      mutationFn: (schedule: FleetSchedule | null) => api.setFleetSchedule(machineId, { schedule }),
      onSuccess,
      onError: toast(t('fleet.board.schedule.saveFailed')),
    }),
    paused: useMutation({
      mutationFn: (paused: boolean) => api.setFleetPaused(machineId, { paused }),
      onSuccess,
      onError: toast(t('fleet.board.pauseFailed')),
    }),
    stop: useMutation({
      mutationFn: (jobId: string) => api.stopFleetJob(machineId, jobId),
      onSuccess,
      onError: toast(t('fleet.board.stopFailed')),
    }),
  };
}
