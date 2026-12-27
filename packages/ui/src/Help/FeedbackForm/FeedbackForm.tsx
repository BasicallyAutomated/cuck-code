/**
 * FeedbackForm — Send feedback (props and when to use it: ../../types.ts). The form pattern: on submit it checks
 * that a kind is chosen and a message written, lists what is missing in the ErrorSummary (focus moves there), and
 * calls `onSubmit` only when both are there. A field's error clears as soon as it is fixed. The diagnostics preview
 * shows only while "Include diagnostics" is on, so what is sent is always what is shown.
 */
import { useId, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { FeedbackFormProps, FormFieldError } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Form } from '../../Form/Form.tsx';
import { RadioGroup } from '../../RadioGroup/RadioGroup.tsx';
import { Switch } from '../../Switch/Switch.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import styles from './FeedbackForm.module.css';

export function FeedbackForm<V extends string>({
  value,
  onChange,
  categories,
  onSubmit,
  attachment,
  diagnostics,
  submitting = false,
  id,
  hideSubmit = false,
}: FeedbackFormProps<V>) {
  const base = useId();
  const ids = { category: `${base}-category`, message: `${base}-message` };
  const [checked, setChecked] = useState(false);

  const problems = (): FormFieldError[] => [
    ...(value.category === null ? [{ fieldId: ids.category, message: t('ui.help.feedback.categoryRequired') }] : []),
    ...(value.message.trim() === '' ? [{ fieldId: ids.message, message: t('ui.help.feedback.messageRequired') }] : []),
  ];
  // Until the first submit nothing is an error; after it, each field's message follows its current value.
  const errors = checked ? problems() : [];
  const errorFor = (fieldId: string) => errors.find((error) => error.fieldId === fieldId)?.message;
  const categoryError = errorFor(ids.category);
  const messageError = errorFor(ids.message);

  return (
    <div className={styles['feedback-form']} data-ui="feedback-form">
      <Form
        {...(id === undefined ? {} : { id })}
        errors={errors}
        errorTitle={t('ui.help.feedback.errorTitle')}
        summaryHeadingLevel={3}
        onSubmit={() => {
          setChecked(true);
          if (submitting || problems().length > 0) return;
          onSubmit();
        }}
      >
        <RadioGroup
          id={ids.category}
          label={t('ui.help.feedback.category')}
          value={value.category}
          options={categories}
          required
          {...(categoryError === undefined ? {} : { error: categoryError })}
          onChange={(category) => {
            onChange({ ...value, category });
          }}
        />
        <TextArea
          id={ids.message}
          label={t('ui.help.feedback.message')}
          description={t('ui.help.feedback.messageDescription')}
          value={value.message}
          rows={5}
          required
          {...(messageError === undefined ? {} : { error: messageError })}
          onChange={(message) => {
            onChange({ ...value, message });
          }}
        />
        {attachment === undefined ? null : <div className={styles['attachment']}>{attachment}</div>}
        {diagnostics === undefined ? null : (
          <div className={styles['diagnostics']}>
            <Switch
              label={t('ui.help.feedback.includeDiagnostics')}
              description={t('ui.help.feedback.includeDiagnosticsDescription')}
              checked={value.includeDiagnostics}
              onChange={(includeDiagnostics) => {
                onChange({ ...value, includeDiagnostics });
              }}
            />
            {value.includeDiagnostics ? diagnostics : null}
          </div>
        )}
        {hideSubmit ? null : (
          <div className={styles['actions']}>
            <Button type="submit" variant="primary" loading={submitting}>
              {submitting ? t('ui.help.feedback.sending') : t('ui.help.feedback.submit')}
            </Button>
          </div>
        )}
      </Form>
    </div>
  );
}
