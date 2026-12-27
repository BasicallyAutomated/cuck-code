/**
 * TokenSample — a decorative visual of one token, by kind. The token NAME reaches CSS as `var(<name>)` through a
 * custom property (CSSOM, CSP-safe), so the sample shows what the token resolves to right now: the active brand, a
 * tuned value, reduced motion's zeroed durations. Each kind is one class in the stylesheet: a new kind is a `kind`
 * member and a class, nothing else.
 */
import type { CSSProperties } from 'react';
import type { TokenSampleProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import styles from './TokenSample.module.css';

export function TokenSample({ kind, token, easing = '--cc-easing-standard', played = false }: TokenSampleProps) {
  const vars =
    kind === 'motion'
      ? { '--_token': `var(${token})`, '--_easing': `var(${easing})` }
      : { '--_token': `var(${token})` };
  return (
    <span
      className={cx(styles['token-sample'], styles[kind])}
      data-ui="token-sample"
      data-kind={kind}
      aria-hidden="true"
      style={vars as CSSProperties}
    >
      {kind === 'motion' ? (
        <span className={cx(styles['dot'], played && styles['played'])} />
      ) : (
        <span className={styles['mark']} />
      )}
    </span>
  );
}
