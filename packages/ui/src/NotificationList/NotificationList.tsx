/**
 * NotificationList — the notification center's rows: a named list; each row is an item-palette button (with
 * `onOpen`) holding the kind's icon, the title, a two-line body excerpt and the time, plus a "Mark as read" icon
 * button beside unread rows. Unread is said in words ("Unread", first in the row's name) as well as by the dot and
 * the heavier title, so it never rests on colour or weight alone. "Mark as read" leaves with the unread state, so
 * pressing it first moves focus to its row (never to the page).
 */
import { useId, useRef } from 'react';
import { t } from '../adapters/strings.ts';
import { LOCALE } from '../strings/locale.ts';
import type { NotificationItemData, NotificationListProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './NotificationList.module.css';

const timeFormat = new Intl.DateTimeFormat(LOCALE, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

function formatAt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : timeFormat.format(date);
}

/** Ids of a row's parts: its name is "Unread" (when unread) + the title; its description, the body and the time. */
interface RowIds {
  readonly unread: string;
  readonly title: string;
  readonly body: string;
  readonly time: string;
}

function rowIds(base: string): RowIds {
  return { unread: `${base}-unread`, title: `${base}-title`, body: `${base}-body`, time: `${base}-time` };
}

function RowContent({ item, ids }: { readonly item: NotificationItemData; readonly ids: RowIds }) {
  return (
    <>
      <span className={styles['icon']} aria-hidden="true">
        <Icon name={item.icon ?? 'notifications'} size="sm" />
      </span>
      <span className={styles['text']}>
        <span className={styles['title']}>
          {item.unread ? (
            <span id={ids.unread} className={hidden['visually-hidden']}>
              {t('ui.notificationList.unread')}
            </span>
          ) : null}
          <span id={ids.title}>{item.title}</span>
        </span>
        <span id={ids.body} className={styles['body']}>
          {item.body}
        </span>
        <time id={ids.time} className={styles['time']} dateTime={item.at}>
          {formatAt(item.at)}
        </time>
      </span>
      {item.unread ? <span className={styles['dot']} aria-hidden="true" /> : null}
    </>
  );
}

export function NotificationList({ label, items, onOpen, onMarkRead }: NotificationListProps) {
  const base = useId();
  const rows = useRef(new Map<string, HTMLElement>());
  const keep = (id: string) => (element: HTMLElement | null) => {
    if (element === null) rows.current.delete(id);
    else rows.current.set(id, element);
  };
  return (
    <ul aria-label={label} className={styles['list']} data-ui="notification-list">
      {items.map((item, index) => {
        const ids = rowIds(`${base}-${String(index)}`);
        const named = {
          'aria-labelledby': item.unread ? `${ids.unread} ${ids.title}` : ids.title,
          'aria-describedby': `${ids.body} ${ids.time}`,
        };
        return (
          <li key={item.id} className={cx(styles['row'], item.unread && styles['unread'])}>
            {onOpen === undefined ? (
              <div className={styles['main']} ref={keep(item.id)} tabIndex={-1}>
                <RowContent item={item} ids={ids} />
              </div>
            ) : (
              <Pressable
                appearance="item"
                inset
                data-ui="notification-item"
                ref={keep(item.id)}
                className={styles['main']}
                {...named}
                onClick={() => {
                  onOpen(item.id);
                }}
              >
                <RowContent item={item} ids={ids} />
              </Pressable>
            )}
            {item.unread && onMarkRead !== undefined ? (
              <span className={styles['action']}>
                <IconButton
                  icon="check"
                  variant="ghost"
                  size="sm"
                  label={t('ui.notificationList.markRead', { title: item.title })}
                  onClick={() => {
                    rows.current.get(item.id)?.focus();
                    onMarkRead(item.id);
                  }}
                />
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
