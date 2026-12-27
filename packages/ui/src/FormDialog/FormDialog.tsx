/**
 * FormDialog — a Dialog whose body is a Form (ErrorSummary at level 3) and whose footer holds Cancel and the submit
 * button; the submit button belongs to the form through its id, so it submits from the footer and Enter in a field
 * submits as well. A submit while `pending` is ignored.
 */
import { useId } from 'react';
import { t } from '../adapters/strings.ts';
import type { FormDialogProps } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { Dialog } from '../Dialog/Dialog.tsx';
import { Form } from '../Form/Form.tsx';
import { Inline } from '../Inline/Inline.tsx';

export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  cancelLabel,
  onSubmit,
  errors,
  pending = false,
  size = 'md',
  tone = 'default',
  children,
  initialFocus,
}: FormDialogProps) {
  const formId = useId();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      size={size}
      {...(description === undefined ? {} : { description })}
      {...(initialFocus === undefined ? {} : { initialFocus })}
      footer={
        <Inline gap="2" justify="end" wrap>
          <Button
            variant="ghost"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {cancelLabel ?? t('ui.confirm.cancel')}
          </Button>
          <Button type="submit" form={formId} variant={tone === 'danger' ? 'danger' : 'primary'} loading={pending}>
            {submitLabel}
          </Button>
        </Inline>
      }
    >
      <div data-ui="form-dialog">
        <Form
          id={formId}
          summaryHeadingLevel={3}
          {...(errors === undefined ? {} : { errors })}
          onSubmit={() => {
            if (!pending) onSubmit();
          }}
        >
          {children}
        </Form>
      </div>
    </Dialog>
  );
}
