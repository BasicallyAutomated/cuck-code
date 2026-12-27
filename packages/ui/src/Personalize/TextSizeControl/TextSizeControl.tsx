/**
 * TextSizeControl — text size as growing letters (props and when to use it: ../../types.ts). Base UI's radio group
 * (arrow keys move and choose) with each radio a segment showing an "A" at its step's scale, named by the step, and a
 * sample line in the body size (which the chosen step has already resized). FieldBase labels the group and wires its
 * description.
 */
import { Radio } from '@base-ui/react/radio';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import type { CSSProperties } from 'react';
import { t } from '../../adapters/strings.ts';
import type { TextSizeControlProps } from '../../types.ts';
import { FieldBase } from '../../primitives/FieldBase.tsx';
import { cx } from '../../lib/cx.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import segmented from '../../SegmentedControl/SegmentedControl.module.css';
import styles from './TextSizeControl.module.css';

/** A letter's size: the body size token times the step's scale (the module's `--_size`). */
const scaled = (scale: number): CSSProperties => ({
  ['--_size' as string]: `calc(var(--cc-font-size-md) * ${String(scale)})`,
});

export function TextSizeControl<V extends string>({
  label,
  value,
  steps,
  onChange,
  description,
  sample,
}: TextSizeControlProps<V>) {
  return (
    <div className={styles['text-size-control']} data-ui="text-size-control">
      <FieldBase
        data-ui="text-size-field"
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
              const step = steps.find((candidate) => candidate.value === next);
              if (step !== undefined) onChange(step.value);
            }}
            aria-orientation="horizontal"
            className={segmented['group']}
          >
            {steps.map((step) => (
              <Radio.Root
                key={step.value}
                value={step.value}
                nativeButton
                aria-label={step.label}
                render={
                  <Pressable
                    appearance="segment"
                    data-ui="text-size-step"
                    className={cx(segmented['segment'], styles['step'])}
                  />
                }
              >
                <span className={styles['letter']} style={scaled(step.scale)} aria-hidden="true">
                  {t('ui.personalize.textSize.letter')}
                </span>
              </Radio.Root>
            ))}
          </BaseRadioGroup>
        )}
      </FieldBase>
      {/* At the live text size: choosing a step resizes the app at once, this line included. */}
      <p className={styles['sample']}>{sample ?? t('ui.personalize.textSize.sample')}</p>
    </div>
  );
}
