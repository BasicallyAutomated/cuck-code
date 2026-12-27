/**
 * The Shadow tab, connected (A5.11): reads the project's shadow reports, records "we did the same" for an event, and
 * promotes an automation (the signed-in person), each answer written into the query's cache. Refreshes every 30
 * seconds while open, so a new firing shows without a reload.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useToast } from '@cuckcode/ui';
import type { CodeShadowReport, CodeShadowReports, CodeShadowRow } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { ShadowView } from './ShadowView.tsx';

const shadowKey = (projectId: string) => [...CODE_QUERY_KEY, 'shadow', projectId] as const;
const REFRESH_MS = 30_000;

export function ShadowPanel() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { project } = useWorkspace();
  const key = shadowKey(project.id);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.getCodeShadowReports(project.id, { signal }),
    refetchInterval: REFRESH_MS,
  });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const failed = (title: CopyText) => (error: unknown) => {
    toast.show({ title, description: t(`errors.code.${toApiErrorBody(error).code}`), tone: 'danger' });
  };
  const keep = (next: CodeShadowReport) => {
    client.setQueryData<CodeShadowReports>(key, (data) =>
      data === undefined
        ? data
        : { automations: data.automations.map((report) => (report.triggerId === next.triggerId ? next : report)) },
    );
  };
  const same = useMutation({
    mutationFn: ({ report, row }: { readonly report: CodeShadowReport; readonly row: CodeShadowRow }) =>
      api.recordCodeShadowActual(report.triggerId, { eventKey: row.eventKey, effects: row.wouldHave }),
    onSuccess: (next) => {
      keep(next);
      toast.show({ title: t('code.unattended.shadow.recorded'), tone: 'success' });
    },
    onError: failed(t('code.unattended.shadow.recordFailed')),
  });
  const promote = useMutation({
    mutationFn: (report: CodeShadowReport) => api.promoteCodeTrigger(report.triggerId),
    onSuccess: (next) => {
      keep(next);
      toast.show({ title: t('code.unattended.shadow.promoted', { name: next.name }), tone: 'success' });
    },
    onError: failed(t('code.unattended.shadow.promoteFailed')),
  });
  const busyId = same.isPending
    ? same.variables.report.triggerId
    : promote.isPending
      ? promote.variables.triggerId
      : null;
  return (
    <ShadowView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      busyId={busyId}
      onSame={(report, row) => {
        same.mutate({ report, row });
      }}
      onPromote={(report) => {
        promote.mutate(report);
      }}
    />
  );
}
