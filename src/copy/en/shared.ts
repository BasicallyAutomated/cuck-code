/** Copy owned by the shared-chat viewer (feature `shared`, /shared/<token>). Titles and names are data. */
export const shared = {
  regionLabel: 'Shared messages',
  errorTitle: 'Couldn’t open this shared chat',
  title: '{title}',
  empty: {
    title: 'Open a shared link',
    description: 'A shared chat opens here from its link.',
  },
  gone: {
    title: 'This link doesn’t work',
    description: 'It was never made, or its owner stopped sharing the chat. Ask them for a new link.',
  },
  forbidden: {
    title: 'You can’t open this link',
    description: 'Its owner shared it with their organization only.',
  },
  noMessages: {
    title: 'No messages',
    description: 'The chat was empty when it was shared.',
  },
  byline: 'Shared by {name} · as of {date}',
  viewOnly: 'View only: later messages are not shown, and nothing here can be changed.',
  messagesLabel: 'Messages of {title}',
  you: 'Person',
  assistant: '{appName}',
} as const;
