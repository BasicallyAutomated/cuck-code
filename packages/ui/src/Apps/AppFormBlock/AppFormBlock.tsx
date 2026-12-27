/**
 * AppFormBlock — an app's form (the props' JSDoc in ../../types.ts says when to use it). The form pattern: validate on
 * submit (required fields), one message per field in the field and the summary, a submit that keeps focus and shows
 * `loading`, a second submit ignored while one runs; then "Added" is announced and the form starts fresh. A refusal
 * (the caller's catalog text: a quota, a lost connection) shows above the fields as a danger callout and is announced.
 */
import { useId, useRef, useState } from 'react';
import type { AppFieldValue } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type { AppFormBlockProps, CopyText, FormFieldError } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Button } from '../../Button/Button.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { Form } from '../../Form/Form.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { Inline } from '../../Inline/Inline.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { AppFieldControl } from '../AppFieldControl/AppFieldControl.tsx';
import { dataText, useAppRuntime } from '../runtime.ts';

type Values = Readonly<Record<string, AppFieldValue>>;

const isBlank = (value: AppFieldValue | undefined): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

export function AppFormBlock({ block }: AppFormBlockProps) {
  const runtime = useAppRuntime();
  const announce = useAnnounce();
  const baseId = useId();
  const [values, setValues] = useState<Values>({});
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [failure, setFailure] = useState<CopyText | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const collection = runtime.collection(block.collection);
  if (collection === undefined) return null;
  const fields = block.fields.flatMap((id) => {
    const field = collection.fields.find((candidate) => candidate.id === id);
    return field === undefined ? [] : [field];
  });
  const fieldId = (id: string): string => `${baseId}-${id}`;
  const errorOf = (id: string): CopyText | undefined => errors.find((error) => error.fieldId === fieldId(id))?.message;
  const add = runtime.addRecord;
  const name = dataText(block.title ?? collection.label);

  const submit = (): void => {
    if (add === null || busy.current) return;
    const problems: FormFieldError[] = fields.flatMap((field) =>
      field.required === true && isBlank(values[field.id])
        ? [{ fieldId: fieldId(field.id), message: t('ui.apps.form.required', { field: field.label }) }]
        : [],
    );
    setErrors(problems);
    setFailure(null);
    if (problems.length > 0) return;
    const record = Object.fromEntries(
      fields.flatMap((field) => {
        const value = values[field.id];
        return isBlank(value) ? [] : [[field.id, value ?? null]];
      }),
    );
    busy.current = true;
    setSaving(true);
    void add(collection.id, record).then((result) => {
      busy.current = false;
      setSaving(false);
      if (result.ok) {
        setValues({});
        announce(t('ui.apps.form.added', { collection: collection.label }));
      } else {
        setFailure(result.message);
        announce(result.message, 'assertive');
      }
    });
  };

  return (
    <Stack gap="3">
      {block.title === undefined ? null : (
        <Heading level={runtime.headingLevel} size="md">
          {block.title}
        </Heading>
      )}
      <Form label={name} onSubmit={submit} errors={errors}>
        <Stack gap="3">
          {failure === null ? null : <Callout tone="danger">{failure}</Callout>}
          {fields.map((field) => {
            const error = errorOf(field.id);
            return (
              <AppFieldControl
                key={field.id}
                kind="field"
                id={fieldId(field.id)}
                field={field}
                value={values[field.id] ?? null}
                disabled={add === null}
                onChange={(value) => {
                  setValues((current) => ({ ...current, [field.id]: value }));
                  if (error !== undefined) {
                    setErrors((current) => current.filter((entry) => entry.fieldId !== fieldId(field.id)));
                  }
                }}
                {...(error === undefined ? {} : { error })}
              />
            );
          })}
          <Inline>
            <Button type="submit" variant="primary" loading={saving} disabled={add === null}>
              {dataText(block.submitLabel)}
            </Button>
          </Inline>
        </Stack>
      </Form>
    </Stack>
  );
}
