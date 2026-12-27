/**
 * Text — body copy on the brand type scale. `truncate` = one line with an ellipsis, or a number of lines to
 * clamp to; `preserveLines` keeps a plain text's own line breaks (licence notices). `as="label"` delegates to the
 * FieldBase primitive (the only module that may render <label>).
 */
import type { CSSProperties } from 'react';
import type { TextProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { FieldLabel } from '../primitives/FieldBase.tsx';
import styles from './Text.module.css';

export function Text({
  children,
  as = 'span',
  size,
  weight,
  tone = 'default',
  mono = false,
  truncate = false,
  preserveLines = false,
  align,
  id,
  dateTime,
  htmlFor,
}: TextProps) {
  const className = cx(
    styles['text'],
    size !== undefined && styles[`size-${size}`],
    weight !== undefined && styles[weight],
    styles[`tone-${tone}`],
    mono && styles['mono'],
    truncate === true && styles['truncate'],
    typeof truncate === 'number' && styles['clamp'],
    preserveLines && truncate === false && styles['preserve-lines'],
    align !== undefined && styles[`align-${align}`],
  );
  // The clamp count is data, not a design value: it reaches CSS as a private custom property (CSSOM, CSP-safe).
  const style = typeof truncate === 'number' ? ({ '--_clamp': truncate } as CSSProperties) : undefined;
  if (as === 'label') {
    return (
      <FieldLabel id={id} htmlFor={htmlFor} className={className} style={style}>
        {children}
      </FieldLabel>
    );
  }
  if (as === 'time') {
    return (
      <time id={id} dateTime={dateTime} className={className} style={style}>
        {children}
      </time>
    );
  }
  const Tag = as;
  return (
    <Tag id={id} className={className} style={style}>
      {children}
    </Tag>
  );
}
