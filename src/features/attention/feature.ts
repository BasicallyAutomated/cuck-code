/**
 * The attention feature's manifest (A2b.7, A2b.12, A2b.14): its tab, with the number of open unread items, over one page
 * (`/attention`: the inbox; `?view=brief`: the morning brief). The brief's notification and the inbox's open it.
 * Enable, disable or reorder it in config/features.ts.
 */
import type { AttentionBadge } from '../../api/contract/index.ts';
import { defineFeature, defineNavBadge } from '../../app/features/manifest.ts';
import { attentionPath } from './params.ts';
import { ATTENTION_BADGE_KEY, isAttentionResource, unreadCount } from './keys.ts';
import { inboxQuery } from './queries.ts';

export const feature = defineFeature({
  id: 'attention',
  // Its catalog (src/copy/en/attention.ts) loads with its code, not at start-up.
  copy: () => import('../../copy/en/attention.ts'),
  routes: [{ id: 'attention', titleKey: 'shell.routes.attention', load: () => import('./route.tsx') }],
  nav: {
    icon: 'routeInbox',
    titleKey: 'shell.routes.attention',
    navPriority: 14,
    badge: defineNavBadge<AttentionBadge>({
      queryKey: ATTENTION_BADGE_KEY,
      load: (api, signal) => api.getAttentionBadge({ signal }),
      count: unreadCount,
      refetchOn: isAttentionResource,
    }),
  },
  // The inbox, and the morning brief's notification, open the page.
  notificationKinds: [
    {
      id: 'attention.item',
      titleKey: 'attention.notifications.item',
      icon: 'routeInbox',
      subject: 'attention',
      open: () => attentionPath('inbox'),
    },
    {
      id: 'attention.brief',
      titleKey: 'attention.notifications.brief',
      icon: 'routeInbox',
      subject: 'brief',
      open: () => attentionPath('brief'),
    },
  ],
  prefetch: ({ queryClient, api }) => queryClient.query(inboxQuery(api)),
});
