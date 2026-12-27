/**
 * The approvals feature's strings shown before its tab's catalog (./approvals.ts) loads: the shell's inbox button
 * (`approvals.inbox`), the settings section's title and the notification kind. What deciding a request asks anywhere
 * (the chat's cards decide too, src/app/approvals) is `security.reauth.approve`: it outlives the tab. Part of the
 * start-up catalog (./core.ts); same namespace, so the keys read `approvals.…` either way.
 */
export const approvalsManifestCopy = {
  inbox: {
    label: 'Approvals',
    open: 'Open approvals',
  },
  settings: {
    title: 'Approvals',
  },
  notifications: {
    request: 'Approval requests',
  },
} as const;
