/**
 * The acceptance panel's data (round two, A5.46): the open project's list from `getCodeAcceptance`, and a person's
 * answer to a proposal from `accept`/`dropCodeAcceptanceProposal`. Server-hosted projects only. Registered by
 * ./panel.ts.
 */
import { ScrollArea, StateView } from '@cuckcode/ui';
import { useCallback } from 'react';
import type { CodeAcceptanceView } from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { Acceptance } from './Acceptance.tsx';
import { useAcceptance, useAnswerAcceptanceProposal } from './use-acceptance.ts';

/** The open project's list (the bottom panel). */
export function AcceptanceView() {
  const { project } = useWorkspace();
  return <AcceptanceList projectId={project.id} />;
}

export function AcceptanceList({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const query = useAcceptance(projectId);
  const answer = useAnswerAcceptanceProposal(projectId);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  const pending = answer.isPending ? answer.variables.proposalId : null;
  return (
    <ScrollArea label={t('acceptance.title')} focusable>
      <StateView
        state={state}
        label={t('acceptance.regionLabel')}
        isEmpty={(data: CodeAcceptanceView) => !data.exists && data.proposals.length === 0}
        empty={{ icon: 'verified', title: t('acceptance.empty.title'), description: t('acceptance.empty.description') }}
        errorTitle={t('acceptance.errorTitle')}
      >
        {(view) => (
          <Acceptance
            view={view}
            answering={pending}
            onAnswer={(proposalId, accept) => {
              answer.mutate({ proposalId, accept });
            }}
          />
        )}
      </StateView>
    </ScrollArea>
  );
}
