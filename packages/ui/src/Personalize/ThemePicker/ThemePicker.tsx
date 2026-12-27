/**
 * ThemePicker — the themes as a radio group of cards (props and when to use it: ../../types.ts). Base UI's radio group
 * gives the roving focus (arrow keys move and choose); each radio is a bare Pressable (the focus ring) around a
 * ThemeCard, named by the theme's name and described by its line. FieldBase labels the group.
 */
import { Radio } from '@base-ui/react/radio';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import { useId } from 'react';
import type { ThemePickerProps } from '../../types.ts';
import { FieldBase } from '../../primitives/FieldBase.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import { ThemeCard } from '../ThemeCard/ThemeCard.tsx';
import styles from './ThemePicker.module.css';

export function ThemePicker({ label, value, themes, onChange, description }: ThemePickerProps) {
  const base = useId();
  return (
    <div className={styles['theme-picker']} data-ui="theme-picker">
      <FieldBase
        data-ui="theme-picker-field"
        labelFor="group"
        label={label}
        {...(description === undefined ? {} : { description })}
      >
        {({ id, ...aria }) => (
          <BaseRadioGroup
            {...aria}
            id={id}
            value={value}
            onValueChange={(next) => {
              const theme = themes.find((candidate) => candidate.id === next);
              if (theme !== undefined) onChange(theme.id);
            }}
            className={styles['grid']}
          >
            {themes.map((theme, index) => {
              const descriptionId = `${base}-${String(index)}`;
              return (
                <Radio.Root
                  key={theme.id}
                  value={theme.id}
                  nativeButton
                  aria-label={theme.name}
                  {...(theme.description === undefined ? {} : { 'aria-describedby': descriptionId })}
                  render={<Pressable appearance="bare" data-ui="theme-option" className={styles['option']} />}
                >
                  <ThemeCard
                    theme={theme.id}
                    name={theme.name}
                    selected={theme.id === value}
                    {...(theme.description === undefined ? {} : { description: theme.description })}
                  />
                  {theme.description === undefined ? null : (
                    <span id={descriptionId} hidden>
                      {theme.description}
                    </span>
                  )}
                </Radio.Root>
              );
            })}
          </BaseRadioGroup>
        )}
      </FieldBase>
    </div>
  );
}
