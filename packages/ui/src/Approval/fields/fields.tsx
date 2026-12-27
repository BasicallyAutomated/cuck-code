/**
 * The field widgets the library ships for an approval's edit form (the registry's `fields`, ../registry.ts). The form
 * picks a widget by the field's `widget`, then its `format` (`multiline`, `email`), then `enum`, then its `type`
 * (`string`, `number`, `integer`, `boolean`, `array`). Each is a library field: label, description and error wired
 * for assistive tech; a value of the wrong type is shown as empty, never thrown away by the widget.
 */
import { dataText } from '../text.ts';
import type { ApprovalFieldWidgetProps } from '../../types.ts';
import { NumberField } from '../../NumberField/NumberField.tsx';
import { Select } from '../../Select/Select.tsx';
import { Switch } from '../../Switch/Switch.tsx';
import { TagInput } from '../../TagInput/TagInput.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { TextField } from '../../TextField/TextField.tsx';

const asText = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

const describe = (field: ApprovalFieldWidgetProps['field']) =>
  field.description === undefined ? {} : { description: dataText(field.description) };

/** Shared field props: label, error, required, disabled, description. */
function base({ label, error, required, disabled, field, name }: ApprovalFieldWidgetProps) {
  return {
    id: `approval-field-${name}`,
    label,
    ...describe(field),
    ...(error === undefined ? {} : { error }),
    ...(required === true ? { required: true } : {}),
    ...(disabled === true || field.readOnly === true ? { disabled: true } : {}),
  };
}

export function StringFieldWidget(props: ApprovalFieldWidgetProps) {
  const { value, onChange, field } = props;
  return (
    <TextField
      {...base(props)}
      type={field.format === 'email' ? 'email' : field.format === 'uri' ? 'url' : 'text'}
      value={asText(value)}
      onChange={onChange}
    />
  );
}

export function MultilineFieldWidget(props: ApprovalFieldWidgetProps) {
  const { value, onChange } = props;
  return <TextArea {...base(props)} rows={6} value={asText(value)} onChange={onChange} />;
}

export function NumberFieldWidget(props: ApprovalFieldWidgetProps) {
  const { value, onChange, field } = props;
  return (
    <NumberField
      {...base(props)}
      value={typeof value === 'number' ? value : null}
      onChange={(next) => {
        onChange(next ?? undefined);
      }}
      {...(field.minimum === undefined ? {} : { min: field.minimum })}
      {...(field.maximum === undefined ? {} : { max: field.maximum })}
      {...(field.type === 'integer' ? { step: 1 } : {})}
    />
  );
}

export function BooleanFieldWidget(props: ApprovalFieldWidgetProps) {
  const { value, onChange } = props;
  return <Switch {...base(props)} checked={value === true} onChange={onChange} />;
}

/** A choice among `enum` (string values; a number enum shows its numbers). */
export function EnumFieldWidget(props: ApprovalFieldWidgetProps) {
  const { value, onChange, field } = props;
  const options = (field.enum ?? []).map((option) => ({ value: String(option), label: dataText(String(option)) }));
  const current = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  return (
    <Select
      {...base(props)}
      value={current}
      options={options}
      onChange={(next: string) => {
        const match = (field.enum ?? []).find((option) => String(option) === next);
        onChange(match ?? next);
      }}
    />
  );
}

/** A list of strings (tags). */
export function ArrayFieldWidget(props: ApprovalFieldWidgetProps) {
  const { value, onChange } = props;
  const items = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  return <TagInput {...base(props)} value={items} onChange={onChange} />;
}
