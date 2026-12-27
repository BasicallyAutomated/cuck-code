/**
 * Shell essentials (Wave 2): the notification center's parts — NotificationList (unread and read rows, with and
 * without actions) and the Popover's rail trigger with an unread count (closed: the screenshot shows the trigger).
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { Grid, NotificationList, Popover, Text, type NotificationItemData } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import styles from '../gallery.module.css';

/** Fixed times, so the screenshots never change with the clock. */
const ITEMS: readonly NotificationItemData[] = [
  {
    id: 'mention',
    title: t('gallery.notificationList.items.mention.title'),
    body: t('gallery.notificationList.items.mention.body'),
    at: '2026-10-14T09:20:00Z',
    unread: true,
    icon: 'mention',
  },
  {
    id: 'reaction',
    title: t('gallery.notificationList.items.reaction.title'),
    body: t('gallery.notificationList.items.reaction.body'),
    at: '2026-10-14T07:05:00Z',
    unread: true,
    icon: 'emoji',
  },
  {
    id: 'message',
    title: t('gallery.notificationList.items.message.title'),
    body: t('gallery.notificationList.items.message.body'),
    at: '2026-10-13T16:45:00Z',
    unread: false,
    icon: 'routeChat',
  },
];

export function EssentialsSection() {
  const [items, setItems] = useState(ITEMS);
  const markRead = (id: string): void => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, unread: false } : item)));
  };
  const unread = items.filter((item) => item.unread).length;
  return (
    <GallerySection name="essentials" title={t('gallery.sections.essentials')}>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.notificationList.caption')}>
          <NotificationList
            label={t('gallery.notificationList.label')}
            items={items}
            onOpen={markRead}
            onMarkRead={markRead}
          />
        </Specimen>
        <Specimen caption={t('gallery.notificationList.readOnlyCaption')}>
          <NotificationList label={t('gallery.notificationList.label')} items={ITEMS} />
        </Specimen>
        <Specimen caption={t('gallery.notificationList.railCaption')}>
          <div className={styles['nav-rail']}>
            <Popover
              trigger={{
                icon: 'notifications',
                label: t('gallery.notificationList.bell'),
                appearance: 'rail',
                badge: unread,
              }}
              title={t('gallery.notificationList.bell')}
            >
              <Text size="sm" tone="muted">
                {t('gallery.notificationList.label')}
              </Text>
            </Popover>
          </div>
        </Specimen>
      </Grid>
    </GallerySection>
  );
}
