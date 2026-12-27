/**
 * ExportFormatPicker — a RadioGroup over a list of format specs: each option is a format's label with what its file
 * holds as the option's description.
 */
import type { ExportFormatPickerProps, RadioOption } from '../../types.ts';
import { RadioGroup } from '../../RadioGroup/RadioGroup.tsx';

export function ExportFormatPicker<F extends string>({
  label,
  formats,
  value,
  onChange,
  disabled = false,
}: ExportFormatPickerProps<F>) {
  return (
    <div data-ui="export-format-picker">
      <RadioGroup
        label={label}
        value={value}
        disabled={disabled}
        options={formats.map((format): RadioOption<F> =>
          format.description === undefined
            ? { value: format.id, label: format.label }
            : { value: format.id, label: format.label, description: format.description },
        )}
        onChange={onChange}
      />
    </div>
  );
}
