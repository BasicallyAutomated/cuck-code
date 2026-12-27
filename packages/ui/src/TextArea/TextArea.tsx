/**
 * TextArea — multi-line input that grows with its content up to a brand max height (`maxHeight="composer"`
 * → --cc-layout-composer-max-height), then scrolls. Growth uses `field-sizing: content` when supported and the
 * rAF-batched fallback in ./autosize.ts otherwise (chosen once via CSS.supports).
 *
 * `TextAreaBase` is the library-internal implementation with one more choice, `appearance`: `field` is the
 * public TextArea (the bordered field box), `bare` draws no box, fill or focus ring of its own, for a shell
 * that draws them around the text and its controls (ComposerField).
 */
import { useLayoutEffect, useRef } from 'react';
import type { TextAreaProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { useMergedRefs } from '../lib/refs.ts';
import { FieldBase, FieldTextArea } from '../primitives/FieldBase.tsx';
import { autosizeMode, createAutosizer, type Autosizer } from './autosize.ts';
import styles from './TextArea.module.css';

export interface TextAreaBaseProps extends TextAreaProps {
  readonly appearance?: 'field' | 'bare';
}

export function TextAreaBase({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  onChange,
  placeholder,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  enterKeyHint,
  rows = 1,
  maxHeight,
  mono = false,
  appearance = 'field',
  'aria-keyshortcuts': ariaKeyShortcuts,
  'aria-controls': ariaControls,
  'aria-activedescendant': ariaActiveDescendant,
  'aria-autocomplete': ariaAutocomplete,
  ref,
}: TextAreaBaseProps) {
  const mode = autosizeMode();
  const element = useRef<HTMLTextAreaElement | null>(null);
  const sizer = useRef<Autosizer | null>(null);
  const mergedRef = useMergedRefs(ref, element);

  useLayoutEffect(() => {
    if (mode !== 'js' || element.current === null) return undefined;
    const autosizer = createAutosizer(element.current);
    sizer.current = autosizer;
    autosizer.schedule();
    return () => {
      autosizer.dispose();
      sizer.current = null;
    };
  }, [mode]);

  // Controlled value changes (typing, clearing after send, drafts restored) re-measure on the next frame.
  useLayoutEffect(() => {
    sizer.current?.schedule();
  }, [value]);

  return (
    <FieldBase
      data-ui="text-area"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {(control) => (
        <FieldTextArea
          {...control}
          ref={mergedRef}
          value={value}
          rows={rows}
          placeholder={placeholder}
          enterKeyHint={enterKeyHint}
          aria-keyshortcuts={ariaKeyShortcuts}
          aria-controls={ariaControls}
          aria-activedescendant={ariaActiveDescendant}
          aria-autocomplete={ariaAutocomplete}
          spellCheck={mono ? false : undefined}
          data-autosize={mode}
          className={cx(
            styles['textarea'],
            mode === 'js' && styles['js'],
            maxHeight === 'composer' && styles['composer'],
            appearance === 'bare' && styles['bare'],
            mono && styles['mono'],
          )}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
        />
      )}
    </FieldBase>
  );
}

export function TextArea(props: TextAreaProps) {
  return <TextAreaBase {...props} />;
}
