/**
 * Slider — Base UI's slider (a native range input inside each thumb: arrow keys, Page Up/Down, Home/End, and
 * pointer dragging on the whole track) with FieldBase's group label, description and error. The value is written
 * at the track's inline end in the catalog's locale (a range through Intl's own range format), and each thumb's
 * `aria-valuetext` says the same. A range's two thumbs are named "{label}, from" and "{label}, to".
 */
import { Slider as BaseSlider } from '@base-ui/react/slider';
import { t } from '../adapters/strings.ts';
import { LOCALE } from '../strings/locale.ts';
import type { SliderProps, SliderValue } from '../types.ts';
import { numberFormatOptions, numberFormatter } from '../lib/number-format.ts';
import { FieldBase } from '../primitives/FieldBase.tsx';
import styles from './Slider.module.css';

const DEFAULT_MAX = 100;
const LARGE_STEP_SHARE = 10;

export function Slider<V extends SliderValue>({
  label,
  hideLabel,
  description,
  error,
  disabled,
  id,
  value,
  onChange,
  onCommit,
  min = 0,
  max = DEFAULT_MAX,
  step = 1,
  largeStep,
  format,
}: SliderProps<V>) {
  const options = numberFormatOptions(format);
  const formatter = numberFormatter(format);
  const range = typeof value !== 'number';
  const values: readonly number[] = range ? value : [value];
  // Base UI hands back a fresh array (or a number) of the same shape it was given.
  const fromBase = (next: number | readonly number[]): V =>
    (typeof next === 'number' ? next : ([next[0] ?? min, next[1] ?? max] as const)) as V;
  const text = range ? formatter.formatRange(values[0] ?? min, values[1] ?? max) : formatter.format(values[0] ?? min);
  return (
    <FieldBase
      data-ui="slider"
      labelFor="group"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      id={id}
    >
      {({ id: rootId, disabled: rootDisabled, 'aria-labelledby': labelledBy, 'aria-describedby': describedBy }) => (
        <BaseSlider.Root
          id={rootId}
          value={range ? [...values] : values[0]}
          onValueChange={(next) => {
            onChange(fromBase(next));
          }}
          {...(onCommit === undefined
            ? {}
            : {
                onValueCommitted: (next: number | readonly number[]) => {
                  onCommit(fromBase(next));
                },
              })}
          min={min}
          max={max}
          step={step}
          largeStep={largeStep ?? Math.max(step, (max - min) / LARGE_STEP_SHARE)}
          locale={LOCALE}
          {...(options === undefined ? {} : { format: options })}
          disabled={rootDisabled}
          aria-labelledby={labelledBy}
          thumbAlignment="edge"
          className={styles['root']}
        >
          <BaseSlider.Control className={styles['control']}>
            <BaseSlider.Track className={styles['track']}>
              <BaseSlider.Indicator className={styles['indicator']} />
              {values.map((_, index) => (
                <BaseSlider.Thumb
                  key={index === 0 ? 'start' : 'end'}
                  index={index}
                  className={styles['thumb']}
                  aria-describedby={describedBy}
                  getAriaLabel={
                    range ? (thumb) => t(thumb === 0 ? 'ui.slider.rangeStart' : 'ui.slider.rangeEnd', { label }) : null
                  }
                  getAriaValueText={(formatted) => formatted}
                />
              ))}
            </BaseSlider.Track>
          </BaseSlider.Control>
          {/* The thumbs carry the value for assistive technology (aria-valuetext); this is its visible twin. */}
          <span className={styles['value']} aria-hidden="true">
            {text}
          </span>
        </BaseSlider.Root>
      )}
    </FieldBase>
  );
}
