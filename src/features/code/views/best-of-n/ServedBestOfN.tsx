/**
 * Best-of-N's panel served by the api (A5.9): the open project's runs, newest first, each as its attempt cards; a
 * pick goes to the server, which takes only an attempt the verifier agreed with. Registered by ./panel.ts.
 */
import { ScrollArea, Stack, StateView } from '@cuckcode/ui';
import { useCallback } from 'react';
import type { BestOfNRunList } from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { AttemptCards } from './AttemptCards.tsx';
import { useBestOfNRuns, usePickBestOfNAttempt } from './use-best-of-n.ts';

const isEmpty = (list: BestOfNRunList): boolean => list.data.length === 0;

export function ServedBestOfN() {
  const { project } = useWorkspace();
  return <BestOfNRuns projectId={project.id} />;
}

export function BestOfNRuns({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const query = useBestOfNRuns(projectId);
  const pick = usePickBestOfNAttempt(projectId);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <ScrollArea label={t('bestOfN.runs')} focusable>
      <StateView
        state={state}
        label={t('bestOfN.runs')}
        isEmpty={isEmpty}
        empty={{ icon: 'compare', title: t('bestOfN.empty.title'), description: t('bestOfN.empty.description') }}
        errorTitle={t('bestOfN.errorTitle')}
      >
        {(list) => (
          <Stack gap="6">
            {list.data.map((run) => (
              <AttemptCards
                key={run.id}
                run={run}
                busy={pick.isPending && pick.variables.runId === run.id}
                onPick={(attemptId) => {
                  pick.mutate({ runId: run.id, attemptId });
                }}
              />
            ))}
          </Stack>
        )}
      </StateView>
    </ScrollArea>
  );
}
