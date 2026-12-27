/**
 * useFieldsForm — the state of a form of fields described by data (FieldsDialogField), shared by FieldsDialog and
 * the `blocking-form` modal preset (internal to packages/ui/src): the values (from `initial`, else a choice's first option),
 * the specs ConfigFields draws, the errors (one per required field left blank, the form pattern; a field's error
 * goes as soon as it has text), and `submit`, which checks and returns the values or null.
 */
import { useState } from 'react';
import type { ConfigFieldSpec, ConfigFieldValue, CopyText, FieldsDialogField, FormFieldError } from '../types.ts';

export interface FieldsForm<K extends string> {
  readonly specs: readonly ConfigFieldSpec[];
  readonly values: Readonly<Record<K, string>>;
  readonly errors: readonly FormFieldError[];
  readonly fieldErrors: Readonly<Record<string, CopyText>>;
  readonly change: (key: string, value: ConfigFieldValue) => void;
  /** Checks the required fields: the values when all are filled, else null (and the errors show). */
  readonly submit: () => Readonly<Record<K, string>> | null;
}

export function useFieldsForm<K extends string>(
  idPrefix: string,
  fields: readonly FieldsDialogField<K>[],
  initial?: Partial<Readonly<Record<K, string>>>,
): FieldsForm<K> {
  const [values, setValues] = useState<Readonly<Record<K, string>>>(
    () =>
      Object.fromEntries(
        fields.map((field) => [field.key, initial?.[field.key] ?? field.options?.[0]?.value ?? '']),
      ) as Record<K, string>,
  );
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const idOf = (key: K): string => `${idPrefix}-${key}`;

  const specs: readonly ConfigFieldSpec[] = fields.map((field) => {
    const common = {
      id: field.key,
      label: field.label,
      ...(field.description === undefined ? {} : { description: field.description }),
    };
    return field.options === undefined
      ? {
          kind: 'text',
          ...common,
          ...(field.required === undefined ? {} : { required: true }),
          ...(field.rows === undefined ? {} : { rows: field.rows }),
        }
      : { kind: 'select', ...common, options: field.options };
  });
  const fieldErrors: Record<string, CopyText> = Object.fromEntries(
    fields.flatMap((field) => {
      const message = errors.find((item) => item.fieldId === idOf(field.key))?.message;
      return message === undefined ? [] : [[field.key, message]];
    }),
  );

  const change = (key: string, value: ConfigFieldValue): void => {
    if (typeof value !== 'string') return;
    setValues((current) => ({ ...current, [key]: value }));
    const id = idOf(key as K);
    if (value.trim() !== '') setErrors((current) => current.filter((item) => item.fieldId !== id));
  };

  const submit = (): Readonly<Record<K, string>> | null => {
    const found = fields.flatMap((field) =>
      field.required !== undefined && values[field.key].trim() === ''
        ? [{ fieldId: idOf(field.key), message: field.required }]
        : [],
    );
    setErrors(found);
    return found.length === 0 ? values : null;
  };

  return { specs, values, errors, fieldErrors, change, submit };
}
