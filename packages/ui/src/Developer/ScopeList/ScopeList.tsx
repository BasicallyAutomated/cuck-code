/**
 * ScopeList — permissions, grouped (the props' JSDoc in ../../types.ts says when to use it): a named region; each group
 * a sub-heading over a list of ScopeItems; a line when there is nothing.
 */
import { useId } from 'react';
import type { ScopeListProps } from '../../types.ts';
import { Heading } from '../../Heading/Heading.tsx';
import { Text } from '../../Text/Text.tsx';
import { ScopeItem } from '../ScopeItem/ScopeItem.tsx';
import styles from './ScopeList.module.css';

export function ScopeList({ label, groups, empty, headingLevel = 3 }: ScopeListProps) {
  const base = useId();
  const shown = groups.filter((group) => group.scopes.length > 0);
  return (
    <section className={styles['scope-list']} data-ui="scope-list" aria-label={label}>
      {shown.length === 0 && empty !== undefined ? (
        <Text size="sm" tone="muted">
          {empty}
        </Text>
      ) : null}
      {shown.map((group) => (
        <div key={group.id} className={styles['group']}>
          {group.title === undefined ? null : (
            <Heading level={headingLevel} size="sm" id={`${base}-${group.id}`}>
              {group.title}
            </Heading>
          )}
          <ul
            className={styles['items']}
            {...(group.title === undefined ? { 'aria-label': label } : { 'aria-labelledby': `${base}-${group.id}` })}
          >
            {group.scopes.map((scope) => (
              <ScopeItem key={scope.id} scope={scope} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
