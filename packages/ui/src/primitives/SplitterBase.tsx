/**
 * SplitterBase — the focusable window-splitter element (APG window splitter): `role="separator"` with a value, one
 * tab stop, and the key and pointer wiring the owner passes in (SplitPane). Its focus ring is the shared one,
 * drawn inside, since the separator sits between two panes that would clip an outset ring.
 */
import type { HTMLAttributes, Ref } from 'react';
import type { CopyText } from '../strings/copy-text.ts';
import { cx } from '../lib/cx.ts';
import pressable from './pressable.module.css';

export interface SplitterBaseProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'role' | 'tabIndex' | 'aria-label' | 'aria-orientation'
> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly label: CopyText;
  /** The separator's own orientation: `vertical` between side-by-side panes. */
  readonly orientation: 'horizontal' | 'vertical';
  readonly value: number;
  readonly min: number;
  readonly max: number;
  /** Id of the pane it sizes. */
  readonly controls: string;
}

export function SplitterBase({
  ref,
  label,
  orientation,
  value,
  min,
  max,
  controls,
  className,
  ...rest
}: SplitterBaseProps) {
  return (
    <div
      {...rest}
      ref={ref}
      role="separator"
      // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex -- a focusable separator is a widget in WAI-ARIA 1.2 (the APG window splitter); the rule still treats `separator` as static
      tabIndex={0}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-controls={controls}
      data-ui="splitter"
      className={cx(pressable['focus-ring-inset'], className)}
    />
  );
}
