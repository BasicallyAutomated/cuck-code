/**
 * Breadcrumbs — the APG breadcrumb: a named `nav` with an ordered list of Links; the last item is the current
 * page, plain text marked `aria-current="page"` (semibold, so not by colour). Separators are decorative chevrons
 * that turn round in right-to-left text.
 *
 * Compact layouts: a trail of more than three items keeps the first and the last two and folds the rest into a
 * "…" Menu that lists them (inside a router; outside one the trail just wraps). Both versions are rendered and
 * CSS picks one by `data-layout`, so a resize never re-renders the trail.
 */
import { useInRouter, useRouterNavigate } from '../adapters/router.ts';
import { t } from '../adapters/strings.ts';
import type { BreadcrumbItem, BreadcrumbsProps, CopyText } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { Link } from '../Link/Link.tsx';
import { Menu } from '../Menu/Menu.tsx';
import { cx } from '../lib/cx.ts';
import styles from './Breadcrumbs.module.css';

/** Trails longer than this fold their middle on compact layouts. */
const COLLAPSE_ABOVE = 3;

function HiddenSteps({ items }: { readonly items: readonly BreadcrumbItem[] }) {
  const navigate = useRouterNavigate();
  return (
    <Menu
      label={t('ui.breadcrumbs.more')}
      icon="more"
      items={items.map((item) => ({
        id: item.id,
        // Data or copy, shown as-is (a document's name).
        label: item.label as CopyText,
        disabled: item.to === undefined,
        onSelect: () => {
          if (item.to !== undefined) navigate(item.to);
        },
      }))}
    />
  );
}

function Separator() {
  return (
    <span className={styles['separator']} aria-hidden="true">
      <Icon name="chevronRight" size="sm" />
    </span>
  );
}

export function Breadcrumbs({ items, label }: BreadcrumbsProps) {
  const inRouter = useInRouter();
  const collapsible = inRouter && items.length > COLLAPSE_ABOVE;
  const middle = collapsible ? items.slice(1, -2) : [];
  return (
    <nav aria-label={label ?? t('ui.breadcrumbs.label')} data-ui="breadcrumbs" className={styles['nav']}>
      <ol className={styles['list']}>
        {items.map((item, index) => {
          const last = index === items.length - 1;
          const folded = middle.includes(item);
          return [
            collapsible && index === 1 ? (
              <li key="more" className={cx(styles['item'], styles['more'])}>
                <HiddenSteps items={middle} />
                <Separator />
              </li>
            ) : null,
            <li key={item.id} className={cx(styles['item'], folded && styles['folded'])}>
              {last ? (
                <span aria-current="page" className={styles['current']}>
                  {item.label}
                </span>
              ) : item.to !== undefined ? (
                <Link to={item.to}>{item.label}</Link>
              ) : (
                <span>{item.label}</span>
              )}
              {last ? null : <Separator />}
            </li>,
          ];
        })}
      </ol>
    </nav>
  );
}
