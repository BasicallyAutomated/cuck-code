/**
 * The progress board's data (A2b.18): the open project's plan files and the chosen plan's board from
 * `getCodeProgress`, and the answer from `answerCodeProgressQuestion`. Server-hosted projects only. Registered by ./panel.ts.
 */
import { ScrollArea, StateView } from '@cuckcode/ui';
import { useCallback, useState } from 'react';
import type { ProgressView as ProgressData } from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { Progress } from './Progress.tsx';
import { useAnswerProgressQuestion, useProgress } from './use-progress.ts';

/** The open project's board (the bottom panel). */
export function ProgressView() {
  const { project } = useWorkspace();
  return <ProgressList projectId={project.id} />;
}

export function ProgressList({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const [plan, setPlan] = useState<string | null>(null);
  const query = useProgress(projectId, plan);
  const answer = useAnswerProgressQuestion(projectId, plan);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  const pending = answer.isPending ? answer.variables.questionId : null;
  return (
    <ScrollArea label={t('progress.title')} focusable>
      <StateView
        state={state}
        label={t('progress.regionLabel')}
        isEmpty={(data: ProgressData) => data.board === null}
        empty={{ icon: 'plan', title: t('progress.empty.title'), description: t('progress.empty.description') }}
        errorTitle={t('progress.errorTitle')}
      >
        {(view) => (
          <Progress
            view={view}
            answering={pending}
            onSelectPlan={setPlan}
            onAnswer={(question, optionIds, text) => {
              const path = view.board?.plan.path;
              if (path === undefined) return;
              answer.mutate({
                plan: path,
                batchId: question.batchId,
                questionId: question.questionId,
                optionIds,
                text,
              });
            }}
          />
        )}
      </StateView>
    </ScrollArea>
  );
}
