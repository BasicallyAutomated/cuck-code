/**
 * The approvals feature's manifest: the center (`approvals` and `approvals/:approvalId`, one page), its tab with the
 * pending count (or, with `approvals.inbox`, no tab: its inbox button beside Notifications opens it, ./InboxTool.tsx), Settings › Approvals
 * (`approvals.trustPolicies`), the "approval request" notification kind and its deep link. Enable, disable or reorder
 * it in config/features.ts; its optional behaviour is CAPABILITIES.approvals (config/capabilities.ts).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { ApprovalCounts } from '../../api/contract/index.ts';
import { defineFeature, defineLink, defineNavBadge } from '../../app/features/manifest.ts';
import { APPROVAL_COUNTS_KEY, APPROVAL_SUBJECT, isApprovalsResource } from '../../app/approvals/queries.ts';
import { APPROVAL_PARAM, approvalPath } from './params.ts';
import { centerQuery } from './queries.ts';

export const feature = defineFeature({
  id: 'approvals',
  // Its catalog (src/copy/en/approvals.ts) loads with its code, not at start-up.
  copy: () => import('../../copy/en/approvals.ts'),
  routes: [
    {
      id: 'approvals',
      titleKey: 'shell.routes.approvals',
      load: () => import('./route.tsx'),
      optionalParam: APPROVAL_PARAM,
    },
  ],
  // A tab with the pending count, unless the shell's inbox button stands in for it (`approvals.inbox`).
  ...(CAPABILITIES.approvals.inbox
    ? { shellTool: { load: () => import('./InboxTool.tsx') } }
    : {
        nav: {
          icon: 'routeApprovals',
          titleKey: 'shell.routes.approvals',
          navPriority: 12,
          badge: defineNavBadge<ApprovalCounts>({
            queryKey: APPROVAL_COUNTS_KEY,
            load: (api, signal) => api.getApprovalCounts({ signal }),
            count: (counts) => counts.pending,
            refetchOn: isApprovalsResource,
          }),
        },
      }),
  ...(CAPABILITIES.approvals.trustPolicies
    ? {
        settingsSections: [
          {
            id: 'approvals-trust',
            titleKey: 'approvals.settings.title',
            group: 'privacy',
            order: 20,
            keywords: [
              'settings.search.terms.approvals.trust',
              'settings.search.terms.approvals.modes',
              'settings.search.terms.approvals.routing',
              'settings.search.terms.approvals.expiry',
              'settings.search.terms.approvals.oneTap',
            ],
            load: () => import('./settings/ApprovalsSection.tsx'),
          },
        ],
      }
    : {}),
  // A new request (an agent's draft, an automation's payment): the notification opens it. It never decides from the
  // notification for medium and higher risk: the request opens (and asks for a recent sign-in there when high).
  notificationKinds: [
    {
      id: 'approvals.request',
      titleKey: 'approvals.notifications.request',
      icon: 'routeApprovals',
      subject: APPROVAL_SUBJECT,
      open: (subject: { readonly id: string }) => approvalPath(subject.id),
    },
  ],
  // Deep links (capability `reach.deepLinks`): `approval/<id>`, open in the center.
  links: [defineLink({ kind: 'approval', params: ['approvalId'], to: (v) => approvalPath(v.approvalId) })],
  prefetch: ({ queryClient, api }) => queryClient.query(centerQuery(api)),
});
