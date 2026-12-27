/**
 * ScopeItem — one permission in words (the props' JSDoc in ../../types.ts says when to use it): its icon (warning-toned
 * when sensitive), what it allows, why it matters, its machine name, and a "Sensitive" badge.
 */
import { t } from '../../adapters/strings.ts';
import type { ScopeItemProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { IconTile } from '../../IconTile/IconTile.tsx';
import styles from './ScopeItem.module.css';

export function ScopeItem({ scope, as: Root = 'li' }: ScopeItemProps) {
  const sensitive = scope.sensitive === true;
  return (
    <Root className={styles['scope-item']} data-ui="scope-item">
      <IconTile icon={scope.icon ?? 'permission'} size="sm" tone={sensitive ? 'warning' : 'neutral'} />
      <span className={styles['text']}>
        <span className={styles['title']}>
          {scope.title}
          {sensitive ? <Badge tone="warning">{t('ui.scopeItem.sensitive')}</Badge> : null}
        </span>
        {scope.description === undefined ? null : <span className={styles['description']}>{scope.description}</span>}
        {scope.code === undefined ? null : <code className={styles['code']}>{scope.code}</code>}
      </span>
    </Root>
  );
}
