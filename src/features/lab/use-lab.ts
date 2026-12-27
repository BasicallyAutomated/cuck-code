/**
 * The Lab's server state: one snapshot query (GET /v1/lab) and two mutations that write their answer back into it —
 * toggling an experiment (PATCH) and running a suite (POST, answers the finished run). A failure says so in a toast;
 * the snapshot only ever holds what the server said.
 */
import { useMutation, useMutationState, useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { ApiErrorCode, Id, LabExperiment, LabRun, LabSnapshot } from '../../api/contract/index.ts';
import { useServices } from '../../app/services.ts';
import { formatCount, toApiErrorBody } from '../../app/shell/index.ts';
import { t } from '../../copy/index.ts';
import { useAnnounce, useToast } from '@cuckcode/ui';
import { LAB_QUERY_KEY, labQuery } from './queries.ts';

export { LAB_QUERY_KEY } from './queries.ts';
const EXPERIMENT_MUTATION_KEY = ['lab', 'experiment'] as const;
const RUN_MUTATION_KEY = ['lab', 'run'] as const;

const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

export function useLabQuery(): UseQueryResult<LabSnapshot> {
  const { api } = useServices();
  return useQuery(labQuery(api));
}

interface ExperimentToggle {
  readonly id: Id;
  readonly enabled: boolean;
}

export function useToggleExperiment() {
  const { api } = useServices();
  const toast = useToast();
  return useMutation({
    mutationKey: EXPERIMENT_MUTATION_KEY,
    mutationFn: ({ id, enabled }: ExperimentToggle) => api.updateLabExperiment(id, { enabled }),
    onError: (error) => {
      toast.show({
        title: t('lab.manage.saveFailed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
    onSuccess: (experiment: LabExperiment, _vars, _context, { client }) => {
      client.setQueryData<LabSnapshot>(LAB_QUERY_KEY, (snapshot) =>
        snapshot === undefined
          ? snapshot
          : {
              ...snapshot,
              experiments: snapshot.experiments.map((item) => (item.id === experiment.id ? experiment : item)),
            },
      );
    },
  });
}

/** Experiment id → the value its unanswered PATCH asked for (shown on the switch until the answer lands). */
export function usePendingToggles(): ReadonlyMap<Id, boolean> {
  const pending = useMutationState({
    filters: { mutationKey: EXPERIMENT_MUTATION_KEY, status: 'pending' },
    select: (mutation) => mutation.state.variables as ExperimentToggle | undefined,
  });
  return new Map(pending.flatMap((toggle) => (toggle === undefined ? [] : [[toggle.id, toggle.enabled] as const])));
}

export function useRunSuite() {
  const { api } = useServices();
  const toast = useToast();
  const announce = useAnnounce();
  return useMutation({
    mutationKey: RUN_MUTATION_KEY,
    mutationFn: (suite: { readonly id: Id; readonly name: string }) => api.runLabSuite(suite.id),
    onError: (error) => {
      toast.show({
        title: t('lab.test.runFailed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
    onSuccess: (run: LabRun, suite, _context, { client }) => {
      client.setQueryData<LabSnapshot>(LAB_QUERY_KEY, (snapshot) =>
        snapshot === undefined
          ? snapshot
          : {
              ...snapshot,
              suites: snapshot.suites.map((item) => (item.id === run.suiteId ? { ...item, lastRun: run } : item)),
            },
      );
      const count = (status: string): string =>
        formatCount(run.cases.filter((result) => result.status === status).length);
      announce(t('lab.test.finished', { suite: suite.name, passed: count('passed'), failed: count('failed') }));
    },
  });
}

/** Ids of the suites with a run in flight. */
export function useRunningSuites(): ReadonlySet<Id> {
  const running = useMutationState({
    filters: { mutationKey: RUN_MUTATION_KEY, status: 'pending' },
    select: (mutation) => (mutation.state.variables as { readonly id: Id } | undefined)?.id,
  });
  return new Set(running.filter((id): id is Id => id !== undefined));
}
