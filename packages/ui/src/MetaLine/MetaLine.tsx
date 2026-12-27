/**
 * MetaLine — short facts in a row (props and when to use it: ../types.ts). A `ul`, one fact per item, named by
 * `label` when given. With `separator="dot"` (the default) a middle dot follows each fact but the last, hidden from
 * assistive technology (it ends a line when the facts wrap, never starts one); `none` spaces icon-led facts apart.
 * A `time` fact renders a `<time>` in the catalog's locale (the time today, the date and time before); a fact's
 * `tone` inks it; a terse fact reads its `accessibleLabel`; a fact's `title` is its tooltip.
 */
import { t } from '../adapters/strings.ts';
import type { MetaItem, MetaLineProps } from '../types.ts';
import { formatMessageTime } from '../Chat/format.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { VisuallyHidden } from '../VisuallyHidden/VisuallyHidden.tsx';
import styles from './MetaLine.module.css';

function Fact({ item }: { readonly item: MetaItem }) {
  const title = item.title === undefined ? {} : { title: item.title };
  if (item.time === undefined) {
    const mono = item.mono === true ? styles['mono'] : undefined;
    if (item.accessibleLabel === undefined)
      return (
        <span className={mono} {...title}>
          {item.label}
        </span>
      );
    return (
      <>
        <span className={mono} aria-hidden="true" {...title}>
          {item.label}
        </span>
        <VisuallyHidden>{item.accessibleLabel}</VisuallyHidden>
      </>
    );
  }
  const time = (
    <time dateTime={item.time} key="time" {...title}>
      {formatMessageTime(item.time)}
    </time>
  );
  if (item.label === '') return time;
  return (
    <span>
      {item.label} {time}
    </span>
  );
}

export function MetaLine({ items, size = 'xs', separator = 'dot', label }: MetaLineProps) {
  if (items.length === 0) return null;
  return (
    <ul
      className={cx(styles['meta-line'], styles[size], styles[separator])}
      data-ui="meta-line"
      {...(label === undefined ? {} : { 'aria-label': label })}
    >
      {items.map((item, index) => (
        <li key={item.id} className={cx(styles['item'], item.tone === undefined ? undefined : styles[item.tone])}>
          {item.icon === undefined ? null : (
            <span className={styles['icon']} aria-hidden="true">
              <Icon name={item.icon} size="sm" />
            </span>
          )}
          <Fact item={item} />
          {separator === 'none' || index === items.length - 1 ? null : (
            <span className={styles['separator']} aria-hidden="true">
              {t('ui.metaLine.separator')}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
