/**
 * EndpointList — an API's endpoints by tag (the props' JSDoc in ../../types.ts says when to use it): a navigation
 * landmark; each tag a small heading over its EndpointRows; a line when nothing matches.
 */
import { useId } from 'react';
import type { EndpointListProps } from '../../types.ts';
import { Text } from '../../Text/Text.tsx';
import { EndpointRow } from '../EndpointRow/EndpointRow.tsx';
import styles from './EndpointList.module.css';

export function EndpointList({ label, groups, selectedId, onSelect, empty }: EndpointListProps) {
  const base = useId();
  const shown = groups.filter((group) => group.endpoints.length > 0);
  return (
    <nav className={styles['endpoint-list']} data-ui="endpoint-list" aria-label={label}>
      {shown.length === 0 && empty !== undefined ? (
        <Text size="sm" tone="muted">
          {empty}
        </Text>
      ) : null}
      {shown.map((group) => (
        <section key={group.id} className={styles['group']} aria-labelledby={`${base}-${group.id}`}>
          <h3 id={`${base}-${group.id}`} className={styles['title']}>
            {group.title}
          </h3>
          <ul className={styles['rows']}>
            {group.endpoints.map((endpoint) => (
              <li key={endpoint.id}>
                <EndpointRow
                  endpoint={endpoint}
                  selected={endpoint.id === selectedId}
                  onSelect={() => {
                    onSelect(endpoint.id);
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
