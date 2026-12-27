/**
 * ApplicationSurface — the ONLY focusable custom surface with keys of its own (internal to packages/ui/src): a `<div
 * role="application">` in the Tab order, named and described, that takes pointer and key events for a drawing or
 * painting surface whose keys are not any standard widget's (MaskCanvas: arrows move a brush, Space paints). Its
 * description MUST say the keys. Inset focus ring (it is usually inside a clipped box).
 */
import type { HTMLAttributes, Ref } from 'react';
import { cx } from '../lib/cx.ts';
import styles from './application-surface.module.css';

export interface ApplicationSurfaceProps extends Pick<
  HTMLAttributes<HTMLDivElement>,
  | 'children'
  | 'className'
  | 'onPointerDown'
  | 'onPointerMove'
  | 'onPointerUp'
  | 'onPointerCancel'
  | 'onKeyDown'
  | 'onKeyUp'
  | 'onBlur'
> {
  readonly label: string;
  /** The id of the text that says the keys. */
  readonly describedBy: string;
  readonly ref?: Ref<HTMLDivElement>;
  readonly 'data-ui'?: string;
}

export function ApplicationSurface({ label, describedBy, className, ref, children, ...rest }: ApplicationSurfaceProps) {
  return (
    <div
      ref={ref}
      role="application"
      aria-label={label}
      aria-describedby={describedBy}
      // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex -- role="application" exists for exactly this: a focusable surface with keys of its own (lint counts the role as non-interactive)
      tabIndex={0}
      className={cx(styles['surface'], className)}
      {...rest}
    >
      {children}
    </div>
  );
}
