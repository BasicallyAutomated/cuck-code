/**
 * SegmentedControl — pick one of a few options (theme: system / light / dark). Base UI ToggleGroup gives
 * the group semantics and roving arrow-key focus; each segment is a Pressable (aria-pressed). A selection
 * can be changed but never cleared.
 */
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import type { SegmentedControlProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { useInheritedDescription } from '../lib/inherited-description.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './SegmentedControl.module.css';

export function SegmentedControl<V extends string>({ label, value, options, onChange }: SegmentedControlProps<V>) {
  // Inside a SettingRow the row's help text describes the group (announced as focus enters it).
  const describedBy = useInheritedDescription();
  return (
    <ToggleGroup
      aria-label={label}
      aria-describedby={describedBy}
      value={[value]}
      onValueChange={(next) => {
        // Clicking the pressed segment would empty the group: keep the current value instead.
        const picked = next.find((candidate) => candidate !== value);
        const option = options.find((candidate) => candidate.value === picked);
        if (option !== undefined) onChange(option.value);
      }}
      className={styles['group']}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          render={<Pressable appearance="segment" data-ui="segment" className={styles['segment']} />}
        >
          {option.icon !== undefined ? <Icon name={option.icon} size="sm" /> : null}
          <span>{option.label}</span>
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
