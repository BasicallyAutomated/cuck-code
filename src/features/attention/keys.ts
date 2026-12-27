/** The attention queries' keys and the nav badge's count: light on purpose (no React, no copy), the manifest is in the entry chunk. */
import type { AttentionBadge } from '../../api/contract/index.ts';

export const ATTENTION_KEY = ['attention'] as const;
export const ATTENTION_BADGE_KEY = [...ATTENTION_KEY, 'badge'] as const;

/** The number on the tab: open and unread. */
export const unreadCount = (badge: AttentionBadge): number => badge.unread;

/** A realtime `resource.changed` that concerns what the inbox lists (approvals, and the inbox's own resource). */
export const isAttentionResource = (resource: string): boolean =>
  resource === 'attention' || resource === 'approvals' || resource.startsWith('approval:');
