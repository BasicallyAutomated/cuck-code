/**
 * One workflow (A4g.2, A4g.3): run it (in the project's sandbox), its last run step by step, the questions it waits
 * on, its versions (newest first) and promoting a version to the organisation's or the server's library. A script,
 * a prompt or an answer is shown as text, never run here. Since A4g.11–A4g.12, A4g.5, A4g.7: its parent and the diff,
 * its description flags, its kit, and where its last run's jobs ran (./LibraryParts.tsx).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type {
  CodeWorkflow,
  CodeWorkflowLibraryScope,
  CodeWorkflowQuestion,
  CodeWorkflowRun,
  CodeWorkflowStepOutcome,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  CodeBlock,
  Disclosure,
  Inline,
  ListRow,
  RowList,
  SettingsSection,
  Stack,
  Text,
  TextField,
  useToast,
  type Tone,
} from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { LIBRARY_KEY, RUN_TONE, workflowsKey } from './keys.ts';
import { ForkedFrom, KitSection, RunExtras, VersionFlags } from './LibraryParts.tsx';

const OUTCOME_TONE: Record<CodeWorkflowStepOutcome, Tone> = {
  cached: 'neutral',
  ran: 'success',
  waiting: 'accent',
  failed: 'danger',
};

function RunSection({ run }: { readonly run: CodeWorkflowRun }) {
  const t = useCopy();
  return (
    <SettingsSection id="code-workflow-run" title={t('code.workflows.lastRun')}>
      <Stack gap="3">
        <Inline gap="2">
          <Badge tone={RUN_TONE[run.status]}>{t(`code.workflows.status.${run.status}`)}</Badge>
          <Text tone="muted">{t('code.workflows.version', { version: run.version })}</Text>
        </Inline>
        {run.refusal === null ? null : (
          <Callout tone="warning" title={t('code.workflows.refused')}>
            {run.refusal.detail}
          </Callout>
        )}
        {run.error === null ? null : (
          <Callout tone="danger" title={t('code.workflows.failedTitle')}>
            {run.error}
          </Callout>
        )}
        <RunExtras run={run} />
        {run.loops.some((loop) => loop.stuck) ? (
          <Callout tone="warning" title={t('code.workflows.stuck')}>
            {t('code.workflows.stuckHelp')}
          </Callout>
        ) : null}
        <RowList label={t('code.workflows.steps')} isEmpty={run.steps.length === 0}>
          {run.steps.map((step) => (
            <ListRow
              key={step.key}
              title={step.key}
              titleMono
              badges={<Badge tone={OUTCOME_TONE[step.outcome]}>{t(`code.workflows.outcome.${step.outcome}`)}</Badge>}
              meta={[
                { id: 'kind', label: t(`code.workflows.kind.${step.kind}`) },
                ...(step.tier === null ? [] : [{ id: 'tier', label: t(`code.workflows.tier.${step.tier}`) }]),
                { id: 'ms', label: t('code.workflows.ms', { ms: step.ms }) },
              ]}
            />
          ))}
        </RowList>
        {run.loops.length === 0 ? null : (
          <RowList label={t('code.workflows.loops')}>
            {run.loops.map((loop) => (
              <ListRow
                key={`${loop.loop}:${loop.id}`}
                title={loop.id}
                titleMono
                description={t(`code.workflows.loopKind.${loop.loop}`)}
                meta={[
                  { id: 'rounds', label: t('code.workflows.rounds', { rounds: loop.rounds, max: loop.max }) },
                  { id: 'stopped', label: t(`code.workflows.stopped.${loop.stopped}`) },
                ]}
              />
            ))}
          </RowList>
        )}
      </Stack>
    </SettingsSection>
  );
}

function Question({
  workflow,
  question,
}: {
  readonly workflow: CodeWorkflow;
  readonly question: CodeWorkflowQuestion;
}) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const [text, setText] = useState('');
  const answer = useMutation({
    mutationFn: (value: string) =>
      api.answerCodeWorkflow(workflow.projectId, workflow.id, { stepKey: question.stepKey, answer: value }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: workflowsKey(workflow.projectId) });
      toast.show({ title: t('code.workflows.answered'), tone: 'success' });
    },
    onError: (error) => {
      toast.show({
        title: t('code.workflows.answerFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  return (
    <Stack gap="2">
      <Text preserveLines>{question.question}</Text>
      {question.choices.length > 0 ? (
        <Inline gap="2">
          {question.choices.map((choice) => (
            <Button
              key={choice}
              variant="secondary"
              loading={answer.isPending}
              onClick={() => {
                answer.mutate(choice);
              }}
            >
              {t('code.workflows.data', { value: choice })}
            </Button>
          ))}
        </Inline>
      ) : (
        <Inline gap="2">
          <TextField
            id={`code-workflow-answer-${question.stepKey}`}
            label={t('code.workflows.answer')}
            value={text}
            onChange={setText}
          />
          <Button
            variant="secondary"
            disabled={text.trim() === ''}
            loading={answer.isPending}
            onClick={() => {
              answer.mutate(text);
            }}
          >
            {t('code.workflows.send')}
          </Button>
        </Inline>
      )}
    </Stack>
  );
}

function Source({ workflow }: { readonly workflow: CodeWorkflow }) {
  const t = useCopy();
  const { api } = useServices();
  const source = useQuery({
    queryKey: [...workflowsKey(workflow.projectId), workflow.id, 'source', workflow.latestVersion],
    queryFn: ({ signal }) =>
      api.getCodeWorkflowSource(workflow.projectId, workflow.id, workflow.latestVersion, { signal }),
  });
  if (source.isError) return <Text tone="muted">{t('code.workflows.sourceError')}</Text>;
  if (source.data === undefined) return <Text tone="muted">{t('code.workflows.sourceLoading')}</Text>;
  return (
    <CodeBlock language="javascript" code={source.data.source} collapsedLines={30}>
      {source.data.source}
    </CodeBlock>
  );
}

export function WorkflowDetail(props: {
  readonly workflow: CodeWorkflow;
  readonly canWork: boolean;
  readonly onBack: () => void;
}) {
  const { workflow, canWork, onBack } = props;
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const { project } = useWorkspace();
  const client = useQueryClient();
  const failed = (title: CopyText) => (error: unknown) => {
    toast.show({ title, description: t(`errors.code.${toApiErrorBody(error).code}`), tone: 'danger' });
  };
  const run = useMutation({
    mutationFn: () => api.runCodeWorkflow(project.id, workflow.id, {}),
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: workflowsKey(project.id) });
      toast.show({
        title: t(`code.workflows.status.${result.status}`),
        tone: RUN_TONE[result.status] === 'danger' ? 'danger' : 'success',
      });
    },
    onError: failed(t('code.workflows.runFailed')),
  });
  const promote = useMutation({
    mutationFn: (scope: CodeWorkflowLibraryScope) =>
      api.promoteCodeWorkflow(project.id, workflow.id, { scope, version: workflow.latestVersion }),
    onSuccess: (entry) => {
      void client.invalidateQueries({ queryKey: workflowsKey(project.id) });
      void client.invalidateQueries({ queryKey: LIBRARY_KEY });
      toast.show({ title: t(`code.workflows.promoted.${entry.scope}`), tone: 'success' });
    },
    onError: failed(t('code.workflows.promoteFailed')),
  });
  const questions = workflow.lastRun?.questions ?? [];
  return (
    <Stack gap="4">
      <Inline gap="2">
        <Button variant="ghost" icon="arrowLeft" onClick={onBack}>
          {t('code.workflows.back')}
        </Button>
        <Text weight="semibold">{workflow.name}</Text>
      </Inline>
      {workflow.description === '' ? null : <Text tone="muted">{workflow.description}</Text>}
      <ForkedFrom workflow={workflow} />
      <VersionFlags workflow={workflow} />
      {canWork ? (
        <Inline gap="2">
          <Button
            variant="primary"
            icon="play"
            loading={run.isPending}
            onClick={() => {
              run.mutate();
            }}
          >
            {t('code.workflows.run')}
          </Button>
          <Button
            variant="secondary"
            loading={promote.isPending}
            onClick={() => {
              promote.mutate('org');
            }}
          >
            {t('code.workflows.promote.org')}
          </Button>
          <Button
            variant="secondary"
            loading={promote.isPending}
            onClick={() => {
              promote.mutate('hub');
            }}
          >
            {t('code.workflows.promote.hub')}
          </Button>
        </Inline>
      ) : (
        <Text tone="muted">{t('code.workflows.readOnly')}</Text>
      )}
      {questions.length === 0 ? null : (
        <SettingsSection id="code-workflow-questions" title={t('code.workflows.questions')}>
          <Stack gap="3">
            {questions.map((question) => (
              <Question key={question.stepKey} workflow={workflow} question={question} />
            ))}
          </Stack>
        </SettingsSection>
      )}
      {workflow.lastRun === null ? (
        <Text tone="muted">{t('code.workflows.neverRun')}</Text>
      ) : (
        <RunSection run={workflow.lastRun} />
      )}
      <SettingsSection id="code-workflow-versions" title={t('code.workflows.versions')}>
        <RowList label={t('code.workflows.versions')}>
          {workflow.versions.map((version) => (
            <ListRow
              key={version.version}
              title={t('code.workflows.version', { version: version.version })}
              description={version.note}
              badges={workflow.promotions
                .filter((promotion) => promotion.version === version.version)
                .map((promotion) => (
                  <Badge key={promotion.scope} tone="accent">
                    {t(`code.workflows.scope.${promotion.scope}`)}
                  </Badge>
                ))}
              meta={[
                { id: 'sha', label: version.sha.slice(0, 12) },
                { id: 'at', label: t('code.workflows.savedAt'), time: version.createdAt },
              ]}
            />
          ))}
        </RowList>
        <Disclosure showLabel={t('code.workflows.showSource')} hideLabel={t('code.workflows.hideSource')} lazy>
          <Source workflow={workflow} />
        </Disclosure>
      </SettingsSection>
      <KitSection workflow={workflow} />
    </Stack>
  );
}
