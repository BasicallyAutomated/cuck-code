/**
 * Select — a native <select> (platform pickers, typeahead, mobile wheels and screen-reader support for
 * free) styled through FieldBase, with a registry chevron.
 */
import { memo, useCallback, useEffect, useRef } from 'react';
import type { SelectOption, SelectProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { FieldBase, FieldSelect } from '../primitives/FieldBase.tsx';
import styles from './Select.module.css';

/**
 * React re-applies a controlled <select>'s selection (`option.selected = true`) on EVERY re-render, even one that
 * changed nothing, and in Chromium and WebKit (WebKitGTK especially) that closes the native popup: a poll, a toast
 * or a delta re-rendering the screen made the dropdown "pop up for a split second then go away". So the select
 * re-renders only when what it shows changed (value, option contents, flags); the latest `onChange` is read
 * through a ref, so a new callback identity alone never re-renders it.
 */
function sameOptions(a: readonly SelectOption<string>[], b: readonly SelectOption<string>[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((o, i) => o.value === b[i]?.value && o.label === b[i].label && o.group === b[i].group))
  );
}

function sameProps(a: SelectProps<string>, b: SelectProps<string>): boolean {
  return (
    a.value === b.value &&
    a.label === b.label &&
    a.hideLabel === b.hideLabel &&
    a.description === b.description &&
    a.error === b.error &&
    a.disabled === b.disabled &&
    a.required === b.required &&
    a.id === b.id &&
    sameOptions(a.options, b.options)
  );
}

function SelectImpl<V extends string>({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  options,
  onChange,
}: SelectProps<V>) {
  return (
    <FieldBase
      data-ui="select"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {(control) => (
        <>
          <FieldSelect
            {...control}
            value={value}
            options={options}
            onChange={(event) => {
              const next = options.find((option) => option.value === event.target.value);
              if (next !== undefined) onChange(next.value);
            }}
          />
          <span className={styles['chevron']}>
            <Icon name="chevronDown" size="sm" />
          </span>
        </>
      )}
    </FieldBase>
  );
}

const MemoSelect = memo(SelectImpl, sameProps as never) as typeof SelectImpl;

/** The memo's `onChange` is one stable function that calls the latest callback (kept in a ref, written in an effect). */
export function Select<V extends string>(props: SelectProps<V>) {
  const latest = useRef(props.onChange);
  useEffect(() => {
    latest.current = props.onChange;
  });
  const onChange = useCallback((next: V) => {
    latest.current(next);
  }, []);
  return <MemoSelect {...props} onChange={onChange} />;
}
