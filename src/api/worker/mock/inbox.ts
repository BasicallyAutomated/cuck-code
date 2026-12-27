/**
 * The mock's notification inbox: the list the notification center reads (./notifications.ts) and that other
 * fragments add to as things happen (a direct message or a mention nobody read: ./messenger-sim.ts). Lives as long
 * as the backend.
 */
import type { AppNotification, Id, NotificationCount } from '../../contract/index.ts';

export class NotificationInbox {
  #items: readonly AppNotification[];

  constructor(items: readonly AppNotification[]) {
    this.#items = items;
  }

  /** Ascending by (createdAt, id), like the collection. */
  get items(): readonly AppNotification[] {
    return this.#items;
  }

  /** Adds one (it is the newest). */
  push(notification: AppNotification): void {
    this.#items = [...this.#items, notification];
  }

  /** Marks `ids` (or every one) read at `at`; unknown ids are ignored. */
  markRead(ids: ReadonlySet<Id> | undefined, at: string): void {
    this.#items = this.#items.map((item) =>
      item.readAt === null && (ids === undefined || ids.has(item.id)) ? { ...item, readAt: at } : item,
    );
  }

  count(): NotificationCount {
    return { unreadCount: this.#items.filter((item) => item.readAt === null).length };
  }
}
