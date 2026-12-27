/**
 * AppFieldControl — the control of one app field or variable, by its type (the props' JSDoc in ../../types.ts says
 * when to use it). The label is the field's (data, through `dataText`); a choice offers "Choose…" first unless a
 * value is set, so an optional choice can be left empty.
 */
import type { AppField, AppFieldValue, AppVariable } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type { AppFieldControlProps, AppVariableValue, CopyText, NumberFieldFormat } from '../../types.ts';
import { Checkbox } from '../../Checkbox/Checkbox.tsx';
import { DatePicker } from '../../DatePicker/DatePicker.tsx';
import { NumberField } from '../../NumberField/NumberField.tsx';
import { Select } from '../../Select/Select.tsx';
import { Switch } from '../../Switch/Switch.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { dataText } from '../runtime.ts';

/** The empty choice of a choice field. */
const NONE = '';

export function AppFieldControl(props: AppFieldControlProps) {
  return props.kind === 'field' ? <FieldControl {...props} /> : <VariableControl {...props} />;
}

interface Common {
  readonly id?: string;
  readonly disabled?: boolean;
}

const common = ({ id, disabled }: Common) => ({
  ...(id === undefined ? {} : { id }),
  ...(disabled === undefined ? {} : { disabled }),
});

function FieldControl({
  field,
  value,
  onChange,
  error,
  ...rest
}: {
  readonly field: AppField;
  readonly value: AppFieldValue;
  readonly onChange: (value: AppFieldValue) => void;
  readonly error?: CopyText;
} & Common) {
  const label = dataText(field.label);
  const shared = {
    label,
    ...common(rest),
    ...(field.required === true ? { required: true } : {}),
    ...(error === undefined ? {} : { error }),
  };
  switch (field.type) {
    case 'text':
      return <TextField {...shared} value={typeof value === 'string' ? value : ''} onChange={onChange} />;
    case 'number':
      return (
        <NumberField
          {...shared}
          value={typeof value === 'number' ? value : null}
          onChange={(next) => {
            onChange(next);
          }}
        />
      );
    case 'date':
      return (
        <DatePicker
          {...shared}
          value={typeof value === 'string' ? value : null}
          onChange={(next) => {
            onChange(next);
          }}
        />
      );
    case 'boolean':
      return <Checkbox {...shared} checked={value === true} onChange={onChange} />;
    case 'choice': {
      const current = typeof value === 'string' ? value : NONE;
      return (
        <Select
          {...shared}
          value={current}
          options={[
            ...(current === NONE || field.required !== true
              ? [{ value: NONE, label: t('ui.apps.values.choose') }]
              : []),
            ...(field.options ?? []).map((option) => ({ value: option, label: dataText(option) })),
          ]}
          onChange={(next) => {
            onChange(next === NONE ? null : next);
          }}
        />
      );
    }
  }
}

/** The format a NumberField can take from a variable's (compact and duration read as plain numbers). */
function fieldFormat(variable: Extract<AppVariable, { readonly type: 'number' }>): NumberFieldFormat | undefined {
  const format = variable.format;
  return format?.kind === 'percent' || format?.kind === 'currency' || format?.kind === 'number' ? format : undefined;
}

function VariableControl({
  variable,
  value,
  onChange,
  ...rest
}: {
  readonly variable: AppVariable;
  readonly value: AppVariableValue;
  readonly onChange: (value: AppVariableValue) => void;
} & Common) {
  const label = dataText(variable.label);
  switch (variable.type) {
    case 'number': {
      const format = fieldFormat(variable);
      return (
        <NumberField
          label={label}
          {...common(rest)}
          value={typeof value === 'number' ? value : variable.initial}
          onChange={(next) => {
            onChange(next ?? variable.min ?? 0);
          }}
          {...(variable.min === undefined ? {} : { min: variable.min })}
          {...(variable.max === undefined ? {} : { max: variable.max })}
          {...(variable.step === undefined ? {} : { step: variable.step })}
          {...(format === undefined ? {} : { format })}
        />
      );
    }
    case 'choice':
      return (
        <Select
          label={label}
          {...common(rest)}
          value={typeof value === 'string' ? value : variable.initial}
          options={variable.options.map((option) => ({ value: option.id, label: dataText(option.label) }))}
          onChange={onChange}
        />
      );
    case 'toggle':
      return (
        <Switch
          label={label}
          {...common(rest)}
          checked={typeof value === 'boolean' ? value : variable.initial}
          onChange={onChange}
        />
      );
  }
}
