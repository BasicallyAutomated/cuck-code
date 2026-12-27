/** CategoryBadge — a category's icon and name in a pill; "Uncategorised" in a dashed, quieter pill without one. */
import { t } from '../../adapters/strings.ts';
import type { CategoryBadgeProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { categoryIconName } from '../format.ts';
import styles from './CategoryBadge.module.css';

export function CategoryBadge({ category }: CategoryBadgeProps) {
  return (
    <span className={cx(styles['category-badge'], category === null && styles['none'])} data-ui="category-badge">
      <Icon name={category === null ? 'categoryOther' : categoryIconName(category.icon)} size="sm" />
      <span className={styles['name']}>{category === null ? t('ui.finance.category.none') : category.name}</span>
    </span>
  );
}
