/** ReasonPicker — the report's reasons as a RadioGroup (each with its line of help), in the registry's order. */
import type { ReasonPickerProps } from '../../types.ts';
import { RadioGroup } from '../../RadioGroup/RadioGroup.tsx';

export function ReasonPicker({ label, reasons, value, onChange, description, error, required, id }: ReasonPickerProps) {
  return (
    <div data-ui="reason-picker">
      <RadioGroup
        label={label}
        value={value}
        onChange={onChange}
        options={reasons.map((reason) => ({
          value: reason.id,
          label: reason.label,
          ...(reason.description === undefined ? {} : { description: reason.description }),
        }))}
        {...(description === undefined ? {} : { description })}
        {...(error === undefined ? {} : { error })}
        {...(required === undefined ? {} : { required })}
        {...(id === undefined ? {} : { id })}
      />
    </div>
  );
}
