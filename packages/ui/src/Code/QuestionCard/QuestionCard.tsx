/**
 * QuestionCard — the agent asks the person something (a `question` part; props: ../../types.ts): the question, its
 * choices (one, or several when `multiple`), a box for an answer in the person's own words when `allowText`, and Send.
 * The answer goes out as an `answer` action; the app sends it as the person's reply, which resumes the turn (a native
 * `ask_user` and a Claude Code session's questions alike). Once answered, the card shows the answer and no form.
 * 2026-11-28: question cards were drawn as nothing in the Code chat, so a question showed only as text.
 */
import { useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { QuestionCardProps, StatusSpec } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { CheckboxGroup } from '../../CheckboxGroup/CheckboxGroup.tsx';
import { RadioGroup } from '../../RadioGroup/RadioGroup.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { PartCard } from '../PartCard/PartCard.tsx';
import styles from './QuestionCard.module.css';

const STATUS: Readonly<Record<QuestionCardProps['part']['status'], StatusSpec['tone']>> = {
  pending: 'warning',
  answered: 'success',
  dismissed: 'neutral',
};

/** The answer as words: the picked options' labels, then the typed text. */
function answerWords(part: QuestionCardProps['part'], optionIds: readonly string[], text: string | null): string {
  const labels = part.options.filter((option) => optionIds.includes(option.id)).map((option) => option.label);
  return [...labels, ...(text === null || text.trim() === '' ? [] : [text.trim()])].join(', ');
}

export function QuestionCard({ part, onAction, busy = false }: QuestionCardProps) {
  const recommended = part.options.filter((option) => option.recommended).map((option) => option.id);
  const [picked, setPicked] = useState<readonly string[]>(
    part.draft?.optionIds ?? (part.multiple ? recommended : recommended.slice(0, 1)),
  );
  const [typed, setTyped] = useState(part.draft?.text ?? '');
  // Questions asked together (`group`): each card's answer is saved (`draft`) and the last one sends them all.
  const [editing, setEditing] = useState(false);
  const pending = part.status === 'pending';
  const saved = pending && part.draft !== undefined && !editing;
  const status: StatusSpec = {
    tone: STATUS[part.status],
    label: saved ? t('ui.code.parts.question.savedStatus') : t(`ui.code.parts.question.status.${part.status}`),
  };
  const sendLabel =
    part.group === undefined
      ? t('ui.code.parts.question.send')
      : part.group.unanswered > 0
        ? t('ui.code.parts.question.save')
        : t('ui.code.parts.question.sendAll');
  const options = part.options.map((option) => ({
    value: option.id,
    label: option.label as CopyText,
    ...(option.description === null ? {} : { description: option.description as CopyText }),
  }));
  const answered = part.answer === null ? '' : answerWords(part, part.answer.optionIds, part.answer.text);
  const canSend = pending && onAction !== undefined && (picked.length > 0 || typed.trim() !== '');

  return (
    <PartCard
      icon="help"
      kind={t('ui.code.parts.kind.question')}
      subject={part.askedBy === null ? '' : t('ui.code.parts.question.askedBy', { title: part.askedBy.title })}
      status={status}
    >
      <p className={styles['question']}>{part.question}</p>
      {pending && part.group !== undefined ? (
        <p className={styles['answer']}>
          {t('ui.code.parts.question.groupHint', {
            index: String(part.group.index + 1),
            count: String(part.group.count),
          })}
        </p>
      ) : null}
      {saved ? (
        <div className={styles['form']}>
          <p className={styles['answer']}>
            {t('ui.code.parts.question.saved', {
              answer: answerWords(part, part.draft.optionIds, part.draft.text),
            })}
          </p>
          <div className={styles['actions']}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setEditing(true);
              }}
            >
              {t('ui.code.parts.question.change')}
            </Button>
          </div>
        </div>
      ) : !pending ? (
        answered === '' ? null : (
          <p className={styles['answer']}>{t('ui.code.parts.question.answer', { answer: answered })}</p>
        )
      ) : (
        <div className={styles['form']}>
          {options.length === 0 ? null : part.multiple ? (
            <CheckboxGroup
              label={t('ui.code.parts.question.choices')}
              groups={[{ id: 'choices', options }]}
              value={picked}
              onChange={setPicked}
              disabled={busy}
            />
          ) : (
            <RadioGroup
              label={t('ui.code.parts.question.choices')}
              hideLabel
              value={picked[0] ?? null}
              options={options}
              onChange={(value) => {
                setPicked([value]);
              }}
              disabled={busy}
            />
          )}
          {part.allowText || options.length === 0 ? (
            <TextField
              label={t(options.length === 0 ? 'ui.code.parts.question.yourAnswer' : 'ui.code.parts.question.other')}
              value={typed}
              onChange={setTyped}
              disabled={busy}
            />
          ) : null}
          <div className={styles['actions']}>
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              disabled={!canSend}
              onClick={() => {
                if (!canSend) return;
                setEditing(false);
                onAction({
                  kind: 'answer',
                  questionId: part.id,
                  // Typed words answer instead of a choice (the person's own answer wins).
                  optionIds: typed.trim() === '' ? picked : [],
                  ...(typed.trim() === '' ? {} : { text: typed.trim() }),
                });
              }}
            >
              {sendLabel}
            </Button>
          </div>
        </div>
      )}
    </PartCard>
  );
}
