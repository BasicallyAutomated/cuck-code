/**
 * FeatureList — what something includes: a named list, each item behind a check icon; an item it lacks behind a
 * dash, muted, with "Not included" said before it (never shown by the icon alone).
 */
import { t } from '../../adapters/strings.ts';
import type { FeatureListProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import hidden from '../../primitives/visually-hidden.module.css';
import styles from './FeatureList.module.css';

export function FeatureList({ items, label }: FeatureListProps) {
  return (
    <ul className={styles['feature-list']} aria-label={label} data-ui="feature-list">
      {items.map((item, index) => {
        const entry = typeof item === 'string' ? { text: item, included: true } : item;
        return (
          // Items are text without ids; their order is their identity (a static list, never reordered).
          <li key={index} className={cx(styles['item'], !entry.included && styles['missing'])}>
            <span className={styles['icon']}>
              <Icon name={entry.included ? 'check' : 'minus'} size="sm" />
            </span>
            <span className={styles['text']}>
              {entry.included ? null : (
                <span className={hidden['visually-hidden']}>{t('ui.featureList.notIncluded')} </span>
              )}
              {entry.text}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
