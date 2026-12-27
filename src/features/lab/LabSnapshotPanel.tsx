/**
 * The Lab snapshot (GET /v1/lab) as a module panel's four states: Traces, Experiments and Evals each render through
 * it, so each fetches what it shows wherever config/workbench.ts places it (one request: they share the query).
 */
import { useCallback, type ReactNode } from 'react';
import type { LabSnapshot } from '../../api/contract/index.ts';
import { toAsyncState } from '../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { StateView } from '@cuckcode/ui';
import { useLabQuery } from './use-lab.ts';

export interface LabSnapshotPanelProps {
  /** The region's name (the module's). */
  readonly label: CopyText;
  /** With the snapshot empty for this module, the Lab's empty state instead (the module's own view says it otherwise). */
  readonly isEmpty?: (snapshot: LabSnapshot) => boolean;
  readonly children: (snapshot: LabSnapshot) => ReactNode;
}

export function LabSnapshotPanel({ label, isEmpty, children }: LabSnapshotPanelProps) {
  const t = useCopy();
  const query = useLabQuery();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={label}
      {...(isEmpty === undefined ? {} : { isEmpty })}
      empty={{ title: t('lab.empty.title'), description: t('lab.empty.description') }}
      errorTitle={t('lab.errorTitle')}
    >
      {children}
    </StateView>
  );
}
