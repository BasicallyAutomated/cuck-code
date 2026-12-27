/**
 * Reach copy (CAPABILITIES.reach): deep links ("Copy link"), web push (the settings section and its soft ask), the
 * notification preferences and the share target's "Share to…" page. Tone: docs/design-bible/02-voice-and-copy.md.
 */
export const reach = {
  link: {
    copy: 'Copy link',
    copied: 'Link copied',
    copyFailed: 'Couldn’t copy the link',
  },
  share: {
    label: 'Share to',
    regionLabel: 'What you shared',
    errorTitle: 'Couldn’t read what you shared',
    empty: {
      title: 'Nothing to share',
      description: 'Share text, a link or files to {appName} from another app, then choose where it goes here.',
    },
    groups: {
      new: 'Start something new',
      conversations: 'Send to a conversation',
    },
    noConversations: 'No recent conversations',
    newChat: { title: 'New chat', description: 'Start a conversation with it' },
    document: { title: 'New document', description: 'Save the text as a document' },
    files: { title: 'Save to Files', description: 'Upload the files to your Files' },
    conversationDescription: 'Add it to your reply',
    failed: 'Couldn’t share it there. Try again.',
    savedFiles: { one: 'Saved {count} file to Files', other: 'Saved {count} files to Files' },
  },
} as const;
