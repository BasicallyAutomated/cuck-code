/**
 * ConfigFields — fields drawn from a spec (the props' JSDoc in ../types.ts says when to use it): a TextField (a TextArea
 * with `rows`), a Select or a Switch per entry, in order, each with its description, required mark and error.
 */
import type { ConfigFieldsProps } from '../types.ts';
import { Select } from '../Select/Select.tsx';
import { Stack } from '../Stack/Stack.tsx';
import { Switch } from '../Switch/Switch.tsx';
import { TextArea } from '../TextArea/TextArea.tsx';
import { TextField } from '../TextField/TextField.tsx';

export function ConfigFields({
  fields,
  values,
  onChange,
  errors = {},
  disabled = false,
  idPrefix = 'config',
}: ConfigFieldsProps) {
  return (
    <Stack gap="4">
      {fields.map((field) => {
        const id = `${idPrefix}-${field.id}`;
        const value = values[field.id];
        const common = {
          id,
          label: field.label,
          disabled,
          ...(field.description === undefined ? {} : { description: field.description }),
        };
        if (field.kind === 'switch') {
          return (
            <Switch
              key={field.id}
              {...common}
              checked={value === true}
              onChange={(checked) => {
                onChange(field.id, checked);
              }}
            />
          );
        }
        const error = errors[field.id];
        const required = field.required === true;
        if (field.kind === 'select') {
          // A required select starts on its first option; an optional one may be left empty.
          const current = typeof value === 'string' ? value : (field.options[0]?.value ?? '');
          return (
            <Select
              key={field.id}
              {...common}
              required={required}
              {...(error === undefined ? {} : { error })}
              value={current}
              options={field.options}
              onChange={(next) => {
                onChange(field.id, next);
              }}
            />
          );
        }
        const text = {
          ...common,
          required,
          ...(error === undefined ? {} : { error }),
          ...(field.placeholder === undefined ? {} : { placeholder: field.placeholder }),
          value: typeof value === 'string' ? value : '',
          onChange: (next: string) => {
            onChange(field.id, next);
          },
        };
        return field.rows === undefined ? (
          <TextField key={field.id} {...text} autoComplete="off" />
        ) : (
          <TextArea key={field.id} {...text} rows={field.rows} />
        );
      })}
    </Stack>
  );
}
