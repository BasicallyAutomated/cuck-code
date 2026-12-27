/**
 * TonePicker — one of the brand's tones as round swatches in a radio group (TonePickerProps): Base UI's radio group
 * (arrow keys move and pick, Tab enters at the chosen one), each swatch a Pressable named by the tone's word, the
 * chosen one ringed and ticked (never colour alone).
 */
import { Radio } from '@base-ui/react/radio';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import { t } from '../adapters/strings.ts';
import type { Tone, TonePickerProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { FieldBase } from '../primitives/FieldBase.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './TonePicker.module.css';

const ALL_TONES: readonly Tone[] = ['accent', 'success', 'warning', 'danger', 'neutral'];

export function TonePicker({ label, value, onChange, tones = ALL_TONES, hideLabel }: TonePickerProps) {
  return (
    <FieldBase data-ui="tone-picker" labelFor="group" label={label} hideLabel={hideLabel}>
      {({ id: groupId, disabled: _disabled, required: _required, ...aria }) => (
        <BaseRadioGroup
          {...aria}
          id={groupId}
          value={value ?? ''}
          onValueChange={(next) => {
            const tone = tones.find((candidate) => candidate === next);
            if (tone !== undefined) onChange(tone);
          }}
          aria-orientation="horizontal"
          className={styles['group']}
        >
          {tones.map((tone) => (
            <Radio.Root
              key={tone}
              value={tone}
              nativeButton
              aria-label={t(`ui.tonePicker.tones.${tone}`)}
              render={<Pressable appearance="bare" data-ui="tone-swatch" className={styles['swatch']} />}
            >
              <span className={cx(styles['fill'], styles[tone])}>
                {tone === value ? <Icon name="check" size="sm" /> : null}
              </span>
            </Radio.Root>
          ))}
        </BaseRadioGroup>
      )}
    </FieldBase>
  );
}
