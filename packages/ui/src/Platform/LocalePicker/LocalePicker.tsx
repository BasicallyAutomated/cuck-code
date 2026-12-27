/**
 * LocalePicker — the language choice as a native Select (platform pickers and typeahead for free), each language
 * named in its own language, with a description of what changing it does.
 */
import type { LocalePickerProps } from '../../types.ts';
import { Select } from '../../Select/Select.tsx';

export function LocalePicker<V extends string>({
  label,
  description,
  value,
  options,
  onChange,
  disabled,
}: LocalePickerProps<V>) {
  return (
    <div data-ui="locale-picker">
      <Select
        label={label}
        value={value}
        options={options}
        onChange={onChange}
        {...(description === undefined ? {} : { description })}
        {...(disabled === undefined ? {} : { disabled })}
      />
    </div>
  );
}
