/**
 * FieldBase — the ONLY `<input>`, `<textarea>`, `<select>` and `<label>` in the app, plus the wiring every
 * form control needs exactly once: a label bound to the control, description and error messages referenced
 * by `aria-describedby` (plus an enclosing SettingRow's description), `aria-invalid`, `required`, and ids
 * derived from one `useId()` (or the caller's id).
 *
 * `FieldBase` lays the parts out and hands the control its ARIA props through a render function, so text
 * fields, selects, checkboxes and switches share one label/description/error implementation while each
 * renders its own control element.
 */
import {
  useId,
  type InputHTMLAttributes,
  type LabelHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { cx } from '../lib/cx.ts';
import { useInheritedDescription } from '../lib/inherited-description.ts';
import styles from './field-base.module.css';
import pressable from './pressable.module.css';
import hidden from './visually-hidden.module.css';

/** ARIA/state props the control element must spread. */
export interface FieldControlProps {
  readonly id: string;
  readonly 'aria-describedby'?: string;
  readonly 'aria-invalid'?: true;
  /** Set with `labelFor="group"`: the id of the group's label. */
  readonly 'aria-labelledby'?: string;
  readonly required?: boolean;
  readonly disabled?: boolean;
}

export interface FieldBaseProps {
  readonly label: CopyText;
  readonly hideLabel?: boolean | undefined;
  readonly description?: CopyText | undefined;
  readonly error?: CopyText | undefined;
  readonly required?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  /** `stack`: label above the control (text, select). `inline`: control first, label beside it (checkbox). `inline-end`: label first, control at the end (switch). */
  readonly placement?: 'stack' | 'inline' | 'inline-end' | undefined;
  /**
   * `control` (default): a `<label>` bound to the control by `htmlFor`. `group`: the label names a group of
   * controls (radios, range thumbs, code slots, a date range): plain text with an id the control references
   * through `aria-labelledby`, since a `<label>` can only name one form control.
   */
  readonly labelFor?: 'control' | 'group' | undefined;
  readonly 'data-ui': string;
  readonly children: (control: FieldControlProps) => ReactNode;
}

export function FieldBase({
  label,
  hideLabel = false,
  description,
  error,
  required = false,
  disabled = false,
  id: idProp,
  placement = 'stack',
  labelFor = 'control',
  'data-ui': ui,
  children,
}: FieldBaseProps) {
  const generated = useId();
  const id = idProp ?? generated;
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const labelId = `${id}-label`;
  // The field's own help first, then its container's (a SettingRow's description), then the error.
  const inheritedId = useInheritedDescription();
  const describedBy = [descriptionId, inheritedId, errorId].filter(Boolean).join(' ');
  const control: FieldControlProps = {
    id,
    ...(describedBy === '' ? {} : { 'aria-describedby': describedBy }),
    ...(error ? { 'aria-invalid': true as const } : {}),
    ...(labelFor === 'group' ? { 'aria-labelledby': labelId } : {}),
    ...(required ? { required: true } : {}),
    ...(disabled ? { disabled: true } : {}),
  };
  const labelClass = cx(styles['label'], hideLabel && hidden['visually-hidden']);
  const labelContent = (
    <>
      {label}
      {required ? (
        <span className={styles['required-mark']} aria-hidden="true">
          {t('ui.field.requiredMark')}
        </span>
      ) : null}
    </>
  );
  return (
    <div className={cx(styles['field'], styles[placement])} data-ui={ui}>
      {labelFor === 'group' ? (
        <span id={labelId} className={labelClass}>
          {labelContent}
        </span>
      ) : (
        <FieldLabel htmlFor={id} className={labelClass}>
          {labelContent}
        </FieldLabel>
      )}
      <div className={styles['control-slot']}>{children(control)}</div>
      {description ? (
        <p id={descriptionId} className={styles['description']}>
          {description}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className={styles['error']}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface FieldLabelProps extends LabelHTMLAttributes<HTMLLabelElement> {
  readonly ref?: Ref<HTMLLabelElement> | undefined;
}

/** A `<label>` (also used by Text/VisuallyHidden `as="label"`). */
export function FieldLabel({ ref, children, ...rest }: FieldLabelProps) {
  return (
    <label ref={ref} {...rest}>
      {children}
    </label>
  );
}

export interface FieldInputProps extends InputHTMLAttributes<HTMLInputElement> {
  readonly ref?: Ref<HTMLInputElement> | undefined;
}

export function FieldInput({ ref, className, ...rest }: FieldInputProps) {
  return <input ref={ref} {...rest} className={cx(styles['control'], pressable['focus-ring'], className)} />;
}

export interface FieldTextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  readonly ref?: Ref<HTMLTextAreaElement> | undefined;
}

export function FieldTextArea({ ref, className, ...rest }: FieldTextAreaProps) {
  return (
    <textarea
      ref={ref}
      {...rest}
      className={cx(styles['control'], styles['multiline'], pressable['focus-ring'], className)}
    />
  );
}

export interface FieldSelectOption {
  readonly value: string;
  readonly label: CopyText;
  /** Consecutive options with the same group go under one `<optgroup>` heading. */
  readonly group?: CopyText | undefined;
}

interface OptionRun {
  readonly group: CopyText | undefined;
  readonly options: FieldSelectOption[];
}

/** Consecutive options sharing a group, in order: each run is one `<optgroup>` (or bare options, ungrouped). */
function runsOf(options: readonly FieldSelectOption[]): OptionRun[] {
  const runs: OptionRun[] = [];
  for (const option of options) {
    const last = runs.at(-1);
    if (last !== undefined && last.group === option.group) last.options.push(option);
    else runs.push({ group: option.group, options: [option] });
  }
  return runs;
}

export interface FieldSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  readonly ref?: Ref<HTMLSelectElement> | undefined;
  readonly options: readonly FieldSelectOption[];
}

export function FieldSelect({ ref, className, options, ...rest }: FieldSelectProps) {
  return (
    <select ref={ref} {...rest} className={cx(styles['control'], styles['select'], pressable['focus-ring'], className)}>
      {runsOf(options).map((run, index) =>
        run.group === undefined ? (
          run.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))
        ) : (
          <optgroup key={`group-${String(index)}`} label={run.group}>
            {run.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </optgroup>
        ),
      )}
    </select>
  );
}
