/**
 * ThemeCard — one theme as a card (props and when to use it: ../../types.ts): the light and dark ThemePreviews side
 * by side, the name and its line, and a check while selected (drawn; ThemePicker's radio says it in words).
 */
import { t } from '../../adapters/strings.ts';
import type { ThemeCardProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { ThemePreview } from '../ThemePreview/ThemePreview.tsx';
import styles from './ThemeCard.module.css';

export function ThemeCard({ theme, name, description, selected = false }: ThemeCardProps) {
  return (
    <span className={cx(styles['theme-card'], selected && styles['selected'])} data-ui="theme-card">
      <span className={styles['previews']}>
        <span className={styles['scheme']}>
          <ThemePreview theme={theme} scheme="light" />
          <span className={styles['scheme-name']} aria-hidden="true">
            {t('ui.personalize.themeCard.light')}
          </span>
        </span>
        <span className={styles['scheme']}>
          <ThemePreview theme={theme} scheme="dark" />
          <span className={styles['scheme-name']} aria-hidden="true">
            {t('ui.personalize.themeCard.dark')}
          </span>
        </span>
      </span>
      <span className={styles['text']}>
        <span className={styles['name']}>{name}</span>
        {description === undefined ? null : <span className={styles['description']}>{description}</span>}
      </span>
      {selected ? (
        <span className={styles['check']} aria-hidden="true">
          <Icon name="check" size="sm" />
        </span>
      ) : null}
    </span>
  );
}
