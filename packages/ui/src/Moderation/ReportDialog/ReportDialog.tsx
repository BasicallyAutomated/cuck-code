/**
 * ReportDialog — the report flow in one Dialog. The form step is a Form (the validate-on-submit pattern: a reason, the
 * details where the reason needs them, at most `detailsMax` characters) with a ReasonPicker, a TextArea, the "also
 * block" Checkbox and the contact line, and Cancel / Report in the footer (the submit button belongs to the form).
 * With `receipt` the same dialog shows the ReportReceipt and Done: focus moves to Done and the receipt's title is
 * announced. Each opening starts a fresh form.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { FormFieldError, ReportDialogProps } from '../../types.ts';
import { announce } from '../../Announcer/store.ts';
import { Button } from '../../Button/Button.tsx';
import { Checkbox } from '../../Checkbox/Checkbox.tsx';
import { Dialog } from '../../Dialog/Dialog.tsx';
import { Form } from '../../Form/Form.tsx';
import { Inline } from '../../Inline/Inline.tsx';
import { Text } from '../../Text/Text.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { ReasonPicker } from '../ReasonPicker/ReasonPicker.tsx';
import { ReportReceipt } from '../ReportReceipt/ReportReceipt.tsx';

const DEFAULT_MAX = 1000;

export function ReportDialog({
  open,
  onOpenChange,
  title,
  description,
  reasons,
  detailsRequiredFor = [],
  detailsMax = DEFAULT_MAX,
  blockLabel,
  pending = false,
  error = null,
  onSubmit,
  receipt = null,
  contact,
}: ReportDialogProps) {
  const formId = useId();
  const ids = { reason: `${formId}-reason`, details: `${formId}-details` };
  const [reason, setReason] = useState<string | null>(null);
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const doneRef = useRef<HTMLButtonElement>(null);

  // A fresh form each time the dialog opens (state adjusted while rendering, React's pattern for a prop change).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReason(null);
      setDetails('');
      setAlsoBlock(false);
      setErrors([]);
    }
  }

  const done = receipt !== null;
  const receiptTitle = receipt?.title;
  // Once per receipt (not per render: callers may build the receipt object on every render).
  useEffect(() => {
    if (receiptTitle === undefined) return;
    announce(receiptTitle);
    doneRef.current?.focus();
  }, [receiptTitle]);

  const needsDetails = reason !== null && detailsRequiredFor.includes(reason);
  const validate = (): FormFieldError[] => {
    const found: FormFieldError[] = [];
    if (reason === null) found.push({ fieldId: ids.reason, message: t('ui.moderation.reasonRequired') });
    const trimmed = details.trim();
    if (needsDetails && trimmed === '')
      found.push({ fieldId: ids.details, message: t('ui.moderation.detailsRequired') });
    else if (trimmed.length > detailsMax)
      found.push({ fieldId: ids.details, message: t('ui.moderation.detailsTooLong', { max: String(detailsMax) }) });
    return found;
  };
  const submit = (): void => {
    if (pending) return;
    const found = validate();
    setErrors(found);
    if (found.length === 0 && reason !== null) onSubmit({ reason, details: details.trim(), alsoBlock });
  };
  const errorOf = (fieldId: string) => errors.find((each) => each.fieldId === fieldId)?.message;
  const close = (): void => {
    onOpenChange(false);
  };
  const reasonError = errorOf(ids.reason);
  const detailsError = errorOf(ids.details);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      {...(description === undefined || done ? {} : { description })}
      footer={
        <Inline gap="2" justify="end" wrap>
          {done ? (
            <Button ref={doneRef} variant="primary" onClick={close}>
              {t('ui.moderation.done')}
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>
                {t('ui.confirm.cancel')}
              </Button>
              <Button type="submit" form={formId} variant="primary" icon="report" loading={pending}>
                {t('ui.moderation.submit')}
              </Button>
            </>
          )}
        </Inline>
      }
    >
      <div data-ui="report-dialog" data-step={done ? 'done' : 'form'}>
        {done ? (
          <ReportReceipt {...receipt} />
        ) : (
          <Form id={formId} summaryHeadingLevel={3} errors={errors} onSubmit={submit}>
            <ReasonPicker
              id={ids.reason}
              label={t('ui.moderation.reasonLabel')}
              reasons={reasons}
              value={reason}
              required
              onChange={(next) => {
                setReason(next);
                setErrors((current) => current.filter((each) => each.fieldId !== ids.reason));
              }}
              {...(reasonError === undefined ? {} : { error: reasonError })}
            />
            <TextArea
              id={ids.details}
              label={t('ui.moderation.detailsLabel')}
              description={t('ui.moderation.detailsHint')}
              value={details}
              rows={3}
              required={needsDetails}
              onChange={(next) => {
                setDetails(next);
                if (detailsError !== undefined && next.trim() !== '' && next.trim().length <= detailsMax)
                  setErrors((current) => current.filter((each) => each.fieldId !== ids.details));
              }}
              {...(detailsError === undefined ? {} : { error: detailsError })}
            />
            {blockLabel === undefined ? null : (
              <Checkbox label={blockLabel} checked={alsoBlock} onChange={setAlsoBlock} />
            )}
            {error === null ? null : (
              <div role="alert">
                <Text size="sm" tone="danger">
                  {error}
                </Text>
              </div>
            )}
            {contact ?? null}
          </Form>
        )}
      </div>
    </Dialog>
  );
}
