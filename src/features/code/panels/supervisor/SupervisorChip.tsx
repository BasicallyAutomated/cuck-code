/**
 * The supervisor chip's data (A2b.8, A2b.13): the project's supervisor status and the organisation's tripwire,
 * refreshed every half minute (the supervisor itself checks every minute). Resuming a tripped organisation is an
 * admin's button in the sheet. Presentational: ./SupervisorContent.tsx.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useServices } from '../../../../app/services.ts';
import { spendPath } from '../../../../app/spend/link.ts';
import { SPEND_TRIPWIRE_KEY } from '../../../../app/spend/queries.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { SupervisorContent } from './SupervisorContent.tsx';

const REFRESH_MS = 30_000;
const supervisorKey = (projectId: string) => [...CODE_QUERY_KEY, 'supervisor', projectId] as const;
// The Spending tab's key: a resume or a save there shows here, and the other way round.
const tripwireKey = SPEND_TRIPWIRE_KEY;

export function SupervisorChip() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { project } = useWorkspace();
  const navigate = useNavigate();
  const settings = spendPath({ tripwire: 'edit' });
  const status = useQuery({
    queryKey: supervisorKey(project.id),
    queryFn: ({ signal }) => api.getCodeSupervisor(project.id, { signal }),
    refetchInterval: REFRESH_MS,
  });
  const tripwire = useQuery({
    queryKey: tripwireKey,
    queryFn: ({ signal }) => api.getSpendTripwire({ signal }),
    refetchInterval: REFRESH_MS,
  });
  const resume = useMutation({
    mutationFn: () => api.resumeSpendTripwire(),
    onSuccess: (next) => {
      client.setQueryData(tripwireKey, next);
      toast.show({ title: t('code.supervisor.resumed'), tone: 'success' });
    },
    onError: (error) => {
      toast.show({
        title: t('code.supervisor.resumeFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const { refetch } = status;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <SupervisorContent
      state={toAsyncState({ status: status.status, data: status.data, error: status.error }, retry)}
      tripwire={tripwire.data ?? null}
      resuming={resume.isPending}
      onResume={() => {
        resume.mutate();
      }}
      {...(settings === null
        ? {}
        : {
            onSettings: () => {
              void navigate(settings);
            },
          })}
    />
  );
}
