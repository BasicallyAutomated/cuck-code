/**
 * Card — the frame of every card (props and when to use it: ../types.ts): a raised, softly elevated container
 * (`raised`, the default) or a quiet bordered record on its ground (`outline`), with token padding (airy by default).
 * `accent` draws its edge in the accent (one accent moment: the recommended plan). Named by `label` or
 * `aria-labelledby` (a `div` is then a group).
 */
import type { CardProps } from '../types.ts';
import { layoutClasses } from '../Layout/layout.ts';
import { LayoutElement } from '../Layout/LayoutElement.tsx';
import { cx } from '../lib/cx.ts';
import styles from './Card.module.css';

export function Card({
  children,
  as = 'div',
  padding = '5',
  variant = 'raised',
  accent = false,
  label,
  busy,
  'aria-labelledby': labelledBy,
}: CardProps) {
  return (
    <LayoutElement
      as={as}
      {...(labelledBy === undefined ? {} : { 'aria-labelledby': labelledBy })}
      {...(label === undefined ? {} : { 'aria-label': label })}
      {...((label !== undefined || labelledBy !== undefined) && as === 'div' ? { role: 'group' } : {})}
      {...(busy === true ? { 'aria-busy': true } : {})}
      className={cx(styles['card'], styles[variant], accent && styles['accent'], ...layoutClasses({ padding, as }))}
    >
      {children}
    </LayoutElement>
  );
}
