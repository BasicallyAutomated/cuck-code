/**
 * FieldsDialog — a FormDialog (so a Modal) of fields described by data, drawn by ConfigFields (the library's one
 * spec-driven field renderer): one TextField (a TextArea with `rows`, a Select with `options`) per field, the values
 * held by useFieldsForm (shared with the `blocking-form` modal preset), the required ones checked on submit (an
 * error per blank field and the summary; a field's error goes as soon as it has text), then `onSubmit` with every
 * value.
 */
import type { FieldsDialogProps } from '../types.ts';
import { ConfigFields } from '../ConfigFields/ConfigFields.tsx';
import { FormDialog } from '../FormDialog/FormDialog.tsx';
import { useFieldsForm } from './use-fields-form.ts';

export function FieldsDialog<K extends string>({
  idPrefix,
  title,
  description,
  submitLabel,
  fields,
  initial,
  pending,
  onSubmit,
  onClose,
}: FieldsDialogProps<K>) {
  const form = useFieldsForm(idPrefix, fields, initial);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      {...(description === undefined ? {} : { description })}
      submitLabel={submitLabel}
      onSubmit={() => {
        if (pending) return;
        const values = form.submit();
        if (values !== null) onSubmit(values);
      }}
      errors={form.errors}
      pending={pending}
    >
      <ConfigFields
        fields={form.specs}
        values={form.values}
        onChange={form.change}
        errors={form.fieldErrors}
        idPrefix={idPrefix}
      />
    </FormDialog>
  );
}
