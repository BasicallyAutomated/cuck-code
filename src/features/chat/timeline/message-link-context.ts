/**
 * "Copy link" on a message (capability `reach.deepLinks`): the conversation view provides one stable function that
 * copies the link of the message in a slot (`/l/message/<conversation>/<message>`, src/app/deep-links); rows read it
 * here and offer it in their More menu. Null (the default, and with the switch off): no Copy link.
 */
import { createContext, use } from 'react';
import type { CopyText } from '../../../copy/index.ts';
import type { MenuItemSpec } from '@cuckcode/ui';
import type { RowKey } from '../../../app/markdown/index.ts';

export const MessageLinkContext = createContext<((slot: RowKey) => void) | null>(null);

/** The More menu item copying this row's link, or none. */
export function useMessageLinkItem(slot: RowKey, label: CopyText): readonly MenuItemSpec[] {
  const copy = use(MessageLinkContext);
  if (copy === null) return [];
  return [
    {
      id: 'copy-link',
      label,
      icon: 'link',
      onSelect: () => {
        copy(slot);
      },
    },
  ];
}
