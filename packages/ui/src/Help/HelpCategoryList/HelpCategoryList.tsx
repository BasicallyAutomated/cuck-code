/**
 * HelpCategoryList — the help topics as a grid of buttons (props and when to use it: ../../types.ts): an IconTile,
 * the name (the button's name), a line on what is in it and the article count (its description).
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { HelpCategoryListProps } from '../../types.ts';
import { IconTile } from '../../IconTile/IconTile.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import styles from './HelpCategoryList.module.css';

export function HelpCategoryList({ label, categories, onOpen }: HelpCategoryListProps) {
  const base = useId();
  return (
    <ul className={styles['help-category-list']} aria-label={label} data-ui="help-category-list">
      {categories.map((category, index) => {
        const id = `${base}-${String(index)}`;
        const describedBy = [category.description === undefined ? undefined : `${id}-description`, `${id}-count`]
          .filter(Boolean)
          .join(' ');
        return (
          <li key={category.id} className={styles['item']}>
            <Pressable
              appearance="item"
              data-ui="help-category"
              className={styles['category']}
              aria-labelledby={`${id}-title`}
              aria-describedby={describedBy}
              onClick={() => {
                onOpen(category.id);
              }}
            >
              {category.icon === undefined ? null : <IconTile icon={category.icon} tone="accent" />}
              <span className={styles['text']}>
                <span id={`${id}-title`} className={styles['title']}>
                  {category.title}
                </span>
                {category.description === undefined ? null : (
                  <span id={`${id}-description`} className={styles['description']}>
                    {category.description}
                  </span>
                )}
                <span id={`${id}-count`} className={styles['count']}>
                  {t(`ui.help.categories.count.${pluralForm(category.count)}`, { count: formatCount(category.count) })}
                </span>
              </span>
            </Pressable>
          </li>
        );
      })}
    </ul>
  );
}
