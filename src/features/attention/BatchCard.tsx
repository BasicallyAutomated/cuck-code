/**
 * One batch of the agent's questions (A2b.12), as the person answers them: each question shows what the agent assumed
 * while it waited, the options (the assumed one marked) and a free-text answer. An answer that differs from the
 * assumption says that a follow-up task was made; one that matches says nothing needs redoing.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type { BatchQuestion } from '../../api/contract/index.ts';
import { useServices } from '../../app/services.ts';
import { pluralForm, toAsyncState } from '../../app/shell/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import { Badge, Button, Callout, Heading, RadioGroup, Stack, StateView, Text, TextArea } from '@cuckcode/ui';
import { batchQuery } from './queries.ts';
import { useAttentionActions } from './use-attention.ts';

export function BatchCard({ batchId }: { readonly batchId: string }) {
  const { api } = useServices();
  const query = useQuery(batchQuery(api, batchId));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('attention.batch.heading')}
      errorTitle={t('attention.batch.errorTitle')}
    >
      {(batch) => {
        const open = batch.questions.filter((question) => question.status === 'open').length;
        return (
          <Stack gap="4" padding="4">
            <Heading level={3}>{t('attention.batch.heading')}</Heading>
            {open > 0 ? (
              <Text tone="muted">{t(`attention.batch.open.${pluralForm(open)}`, { count: open })}</Text>
            ) : null}
            {batch.questions.map((question) => (
              <QuestionBlock key={question.id} batchId={batchId} question={question} />
            ))}
          </Stack>
        );
      }}
    </StateView>
  );
}

function QuestionBlock({ batchId, question }: { readonly batchId: string; readonly question: BatchQuestion }) {
  const { answer } = useAttentionActions();
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText] = useState('');
  const canSend = picked !== null || text.trim() !== '';
  return (
    <Stack gap="2">
      <Text weight="semibold">{question.question}</Text>
      <Text tone="muted">
        <Badge>{t('attention.batch.assumed')}</Badge> {question.assumption}
      </Text>
      {question.blocking && question.status === 'open' ? (
        <Callout tone="warning">{t('attention.batch.blocking')}</Callout>
      ) : null}
      {question.status === 'open' ? (
        <>
          {question.options.length > 0 ? (
            <RadioGroup
              label={t('attention.batch.optionsLabel')}
              value={picked}
              // An option's label is the agent's own words: data, not catalog copy.
              options={question.options.map((option) => ({ value: option.id, label: option.label as CopyText }))}
              onChange={setPicked}
            />
          ) : null}
          <TextArea label={t('attention.batch.textLabel')} value={text} onChange={setText} rows={2} />
          <Button
            size="sm"
            loading={answer.isPending}
            disabled={!canSend}
            onClick={() => {
              answer.mutate({
                batchId,
                questionId: question.id,
                body: { optionIds: picked === null ? [] : [picked], text: text.trim() === '' ? null : text.trim() },
              });
            }}
          >
            {t('attention.batch.submit')}
          </Button>
        </>
      ) : (
        <Text tone="muted">
          {question.status === 'answered' ? t('attention.batch.answered') : t('attention.batch.dismissed')}
          {question.overturned === null
            ? question.status === 'answered'
              ? ` · ${t('attention.batch.keptAssumption')}`
              : ''
            : ` · ${t('attention.batch.overturned', { title: question.overturned.title })}`}
        </Text>
      )}
    </Stack>
  );
}
