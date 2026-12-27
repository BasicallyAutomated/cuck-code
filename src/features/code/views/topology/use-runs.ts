/**
 * The project's runs, read again every 2 s while one of them is still going (the live updates), and the Stop
 * mutation. A run that ended is final: nothing is polled for it.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Run, RunsList } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const runsKey = (projectId: string) => [...CODE_QUERY_KEY, 'runs', projectId] as const;

export const LIVE_INTERVAL_MS = 2_000;

const LIVE = new Set<Run['state']>(['starting', 'running', 'collecting']);

export const isLive = (run: Run): boolean => LIVE.has(run.state);

export function useRuns(projectId: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: runsKey(projectId),
    queryFn: ({ signal }) => api.listRuns(projectId, { signal }),
    refetchInterval: (query) => ((query.state.data?.runs ?? []).some(isLive) ? LIVE_INTERVAL_MS : false),
  });
}

export function useStopRun(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api.stopRun(runId),
    onSuccess: (run) => {
      client.setQueryData<RunsList>(runsKey(projectId), (list) =>
        list === undefined ? list : { runs: list.runs.map((item) => (item.id === run.id ? run : item)) },
      );
    },
  });
}
