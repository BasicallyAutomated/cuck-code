/**
 * EndpointRow — one endpoint, selectable (the props' JSDoc in ../../types.ts says when to use it): a row-shaped button
 * with its MethodBadge, its path (monospace, breaking after slashes) and its summary; the current one carries
 * `aria-current` and the item appearance's indicator.
 */
import type { EndpointRowProps } from '../../types.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import { MethodBadge } from '../MethodBadge/MethodBadge.tsx';
import styles from './EndpointRow.module.css';

/** A break opportunity after each slash, so a long path wraps at its segments. */
function breakable(path: string) {
  return path.split('/').map((segment, index, all) => (
    <span key={index}>
      {segment}
      {index < all.length - 1 ? (
        <>
          /<wbr />
        </>
      ) : null}
    </span>
  ));
}

export function EndpointRow({ endpoint, selected = false, onSelect }: EndpointRowProps) {
  return (
    <Pressable
      appearance="item"
      inset
      data-ui="endpoint-row"
      className={styles['endpoint-row']}
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
    >
      <MethodBadge method={endpoint.method} />{' '}
      <span className={styles['text']}>
        <code className={styles['path']}>{breakable(endpoint.path)}</code>{' '}
        {endpoint.summary === undefined ? null : <span className={styles['summary']}>{endpoint.summary}</span>}
      </span>
    </Pressable>
  );
}
