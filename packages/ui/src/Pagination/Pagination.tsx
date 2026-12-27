/**
 * Pagination — a named `nav` of page buttons. `pages`: Previous, the first page, a window of `siblings` pages
 * around the current one, the last page, and a decorative ellipsis wherever pages are skipped (never in place
 * of a single page: that page shows instead). `compact`: Previous, "Page n of m" (a polite status, so the change
 * is heard), Next. The current page is `aria-current="page"`, drawn semibold on the selected tint. Previous and
 * Next stay focusable when they become unavailable at either end (`aria-disabled`), so focus never drops.
 */
import { t } from '../adapters/strings.ts';
import type { PaginationProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { formatCount } from '../lib/count.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import { pageRange } from './range.ts';
import styles from './Pagination.module.css';

function Step({
  direction,
  page,
  pageCount,
  onPageChange,
}: Pick<PaginationProps, 'page' | 'pageCount' | 'onPageChange'> & { readonly direction: 'previous' | 'next' }) {
  const target = direction === 'previous' ? page - 1 : page + 1;
  const unavailable = target < 1 || target > pageCount;
  return (
    <Pressable
      appearance="ghost"
      data-ui="icon-button"
      aria-label={direction === 'previous' ? t('ui.pagination.previous') : t('ui.pagination.next')}
      disabled={unavailable}
      focusableWhenDisabled
      className={styles['button']}
      onClick={() => {
        onPageChange(target);
      }}
    >
      <Icon name={direction === 'previous' ? 'chevronLeft' : 'chevronRight'} size="sm" />
    </Pressable>
  );
}

export function Pagination({ page, pageCount, onPageChange, variant = 'pages', siblings = 1, label }: PaginationProps) {
  const count = Math.max(1, pageCount);
  const current = Math.min(Math.max(1, page), count);
  return (
    <nav aria-label={label ?? t('ui.pagination.label')} data-ui="pagination" className={styles['nav']}>
      <ul className={styles['list']}>
        <li className={styles['item']}>
          <Step direction="previous" page={current} pageCount={count} onPageChange={onPageChange} />
        </li>
        {variant === 'compact' ? (
          <li className={cx(styles['item'], styles['position'])}>
            <span role="status">
              {t('ui.pagination.pageOf', { page: formatCount(current), count: formatCount(count) })}
            </span>
          </li>
        ) : (
          pageRange(current, count, siblings).map((entry) =>
            typeof entry === 'number' ? (
              <li key={entry} className={styles['item']}>
                <Pressable
                  appearance="item"
                  data-ui="button"
                  data-cue="content"
                  aria-label={t('ui.pagination.page', { page: formatCount(entry) })}
                  aria-current={entry === current ? 'page' : undefined}
                  className={cx(styles['button'], styles['page'])}
                  onClick={() => {
                    if (entry !== current) onPageChange(entry);
                  }}
                >
                  {formatCount(entry)}
                </Pressable>
              </li>
            ) : (
              <li key={entry} className={cx(styles['item'], styles['gap'])} aria-hidden="true">
                …
              </li>
            ),
          )
        )}
        <li className={styles['item']}>
          <Step direction="next" page={current} pageCount={count} onPageChange={onPageChange} />
        </li>
      </ul>
    </nav>
  );
}
