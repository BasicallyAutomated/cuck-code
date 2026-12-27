/**
 * ThemePreview — the app in miniature, in one theme and scheme (props and when to use it: ../../types.ts). The outer
 * element carries `data-theme-scope` (config/personalize.ts › THEME_SCOPE_ATTRIBUTE), for which the brand plugin
 * emits that theme's full colour set; SchemeScope inside picks light or dark. Decorative: shapes only, no text.
 */
import type { ThemePreviewProps } from '../../types.ts';
import { SchemeScope } from '../../Tokens/SchemeScope/SchemeScope.tsx';
import styles from './ThemePreview.module.css';

export function ThemePreview({ theme, scheme }: ThemePreviewProps) {
  return (
    <div className={styles['theme-preview']} data-theme-scope={theme} data-ui="theme-preview" aria-hidden="true">
      <SchemeScope scheme={scheme} padding="2">
        <span className={styles['canvas']}>
          <span className={styles['card']}>
            <span className={styles['line-strong']} />
            <span className={styles['line']} />
            <span className={styles['button']} />
          </span>
          <span className={styles['bubble']} />
        </span>
      </SchemeScope>
    </div>
  );
}
