/**
 * What a message row may do about a message (capability group `moderation`): the conversation view provides one
 * stable object (its callbacks read the latest state through refs) that reports the message in a slot, or blocks its
 * author; messenger rows read it here and offer Report / Block in their More menu. Null
 * (the default, and with both switches off): no such actions.
 */
import { createContext, use } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { RowKey } from '../../../app/markdown/index.ts';
import { t } from '../../../copy/index.ts';
import type { MenuItemSpec } from '@cuckcode/ui';

export interface RowModeration {
  readonly report: (slot: RowKey) => void;
  readonly block: (slot: RowKey) => void;
}

export const RowModerationContext = createContext<RowModeration | null>(null);

/** The More menu items about another person's message: Report, Block {name}. */
export function useModerationItems(slot: RowKey, author: string, applies: boolean): readonly MenuItemSpec[] {
  const moderation = use(RowModerationContext);
  if (moderation === null || !applies) return [];
  return [
    ...(CAPABILITIES.moderation.report
      ? [
          {
            id: 'report',
            label: t('moderation.report.action'),
            icon: 'report' as const,
            onSelect: () => {
              moderation.report(slot);
            },
          },
        ]
      : []),
    ...(CAPABILITIES.moderation.blockMute
      ? [
          {
            id: 'block',
            label: t('moderation.block.action', { name: author }),
            icon: 'block' as const,
            danger: true,
            onSelect: () => {
              moderation.block(slot);
            },
          },
        ]
      : []),
  ];
}
