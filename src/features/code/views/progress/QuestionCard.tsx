/**
 * One open question on the board (A2b.18): what was asked and assumed, the agent's recommendation, the lines an answer
 * moves, and the form that answers it. The recommended option is pre-selected, never sent until the person presses
 * the button. The plan's and the agent's words are data shown as text.
 */
import { Badge, Button, Form, RadioGroup, Stack, Text, TextField } from '@cuckcode/ui';
import { useState } from 'react';
import type { ProgressQuestion } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import styles from './Progress.module.css';

export interface QuestionCardProps {
  readonly question: ProgressQuestion;
  readonly pending: boolean;
  readonly onAnswer: (question: ProgressQuestion, optionIds: readonly string[], text: string | null) => void;
}

export function QuestionCard({ question, pending, onAnswer }: QuestionCardProps) {
  const t = useCopy();
  const recommended = question.options.find((option) => option.recommended)?.id ?? '';
  const [choice, setChoice] = useState(recommended);
  const [text, setText] = useState('');
  const typed = text.trim();
  const ready = choice !== '' || typed !== '';
  return (
    <li className={styles['item']} data-ui="progress-question" data-question-id={question.questionId}>
      <div className={styles['item-head']}>
        <Text weight="semibold" as="p">
          {question.question}
        </Text>
        {question.blocking ? <Badge tone="warning">{t('progress.questions.blocking')}</Badge> : null}
      </div>
      <Text size="sm" tone="muted">
        {t('progress.questions.assumed', { assumption: question.assumption })}
      </Text>
      {question.recommended === null ? null : (
        <Text size="sm">{t('progress.questions.recommended', { answer: question.recommended })}</Text>
      )}
      <Text size="sm" tone="muted" data-ui="progress-unblocks">
        {question.unblocks.length === 0
          ? t('progress.questions.unblocksNothing')
          : t('progress.questions.unblocks', { lines: question.unblocks.map((line) => line.id).join(', ') })}
      </Text>
      <Form
        label={t('progress.verbatim', { text: question.question })}
        onSubmit={() => {
          if (!ready || pending) return;
          onAnswer(question, choice === '' || typed !== '' ? [] : [choice], typed === '' ? null : typed);
        }}
      >
        <Stack gap="2">
          {question.options.length === 0 ? null : (
            <RadioGroup
              label={t('progress.questions.optionsLabel')}
              value={typed === '' ? choice : ''}
              options={question.options.map((option) => ({
                value: option.id,
                label: t('progress.verbatim', { text: option.label }),
              }))}
              onChange={(value) => {
                setChoice(value);
                setText('');
              }}
            />
          )}
          <TextField label={t('progress.questions.textLabel')} value={text} onChange={setText} />
          <Button type="submit" loading={pending} disabled={!ready}>
            {t('progress.questions.submit')}
          </Button>
        </Stack>
      </Form>
    </li>
  );
}
