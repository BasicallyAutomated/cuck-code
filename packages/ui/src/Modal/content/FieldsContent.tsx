/**
 * The `blocking-form` modal preset's content (a lazy chunk): a Form (the modal's `formId`, so the footer's submit
 * action submits it, and Enter in a field does too) of fields described by data (useFieldsForm + ConfigFields, as
 * FieldsDialog draws them). A valid submit resolves the modal with the values.
 */
import type { FieldsDialogField, ModalContentProps } from '../../types.ts';
import { ConfigFields } from '../../ConfigFields/ConfigFields.tsx';
import { useFieldsForm } from '../../FieldsDialog/use-fields-form.ts';
import { Form } from '../../Form/Form.tsx';

type Values = Readonly<Record<string, string>> | null;

export interface FieldsBodyProps extends ModalContentProps<Values> {
  readonly fields: readonly FieldsDialogField<string>[];
  readonly initial?: Readonly<Record<string, string>> | undefined;
}

export function FieldsBody({ id, formId, resolve, fields, initial }: FieldsBodyProps) {
  const form = useFieldsForm(id, fields, initial);
  return (
    <Form
      id={formId}
      summaryHeadingLevel={3}
      errors={form.errors}
      onSubmit={() => {
        const values = form.submit();
        if (values !== null) resolve(values);
      }}
    >
      <ConfigFields
        fields={form.specs}
        values={form.values}
        onChange={form.change}
        errors={form.fieldErrors}
        idPrefix={id}
      />
    </Form>
  );
}
