/** Copy owned by shared conversations (capability `sharing.conversations`): chat's Share dialog. */
export const sharing = {
  action: 'Share',
  title: 'Share “{title}”',
  description: 'People with the link see the conversation as it is now; later messages stay private.',
  access: {
    label: 'What people with the link can do',
    view: 'View',
    viewHint: 'Read the conversation as it is now.',
    continue: 'View and continue',
    continueHint: 'Also continue it as their own copy.',
  },
  visibility: {
    label: 'Who can open the link',
    org: 'People in {org}',
    orgPlain: 'People with access to this app',
    anyone: 'Anyone with the link',
    anyoneOff: 'This app allows sharing inside it only.',
  },
  meta: {
    snapshot: 'Snapshot of {date}',
    views: {
      one: '{count} view',
      other: '{count} views',
    },
  },
  shared: 'Link created and copied',
  updated: 'Link updated',
  revoked: 'Sharing stopped. The link no longer works.',
  failed: 'Couldn’t change sharing',
} as const;
