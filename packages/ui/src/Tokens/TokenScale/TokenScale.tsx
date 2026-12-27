/** TokenScale — an ordered, named list of TokenCards (one per step), in rows or auto-filling columns. */
import type { TokenScaleProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import { TokenCard } from '../TokenCard/TokenCard.tsx';
import styles from './TokenScale.module.css';

export function TokenScale({ label, items, layout = 'rows' }: TokenScaleProps) {
  return (
    <ul className={cx(styles['token-scale'], styles[layout])} data-ui="token-scale" aria-label={label}>
      {items.map(({ id, ...item }) => (
        <TokenCard key={id} as="li" {...item} />
      ))}
    </ul>
  );
}
