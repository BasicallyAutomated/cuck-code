/**
 * Help and feedback copy (capability group `help`; src/app/help): the help center, the "?" button, feedback, What's
 * new and their settings section. The articles and release notes themselves are content (help/*.md, CHANGELOG.md),
 * not copy. Tone: docs/design-bible/02-voice-and-copy.md (plain, calm, always the next step).
 */
export const help = {
  panel: {
    title: 'Help',
    /** Names the panel's scrolling body. */
    label: 'Help center',
    back: 'Help center',
    aboutPage: 'About this page',
    topics: 'Browse topics',
    topicArticles: 'Articles in {topic}',
    loading: 'Loading help',
    errorTitle: 'Couldn’t load help',
    empty: 'No help articles yet.',
    emptyDescription: 'Articles your team writes will show up here.',
    more: 'More help',
  },
  article: {
    notFound: 'This article isn’t available',
    notFoundDescription: 'It may have moved. Search the help center, or browse its topics.',
    errorTitle: 'Couldn’t load this article',
    stillStuck: 'Still stuck? Tell us what happened and we’ll take a look.',
  },
  actions: {
    helpCenter: 'Help center',
    whatsNew: 'What’s new',
    feedback: 'Send feedback',
    support: 'Contact support',
    shortcuts: 'Keyboard shortcuts',
  },
  /** The "?" in every page header. */
  headerButton: {
    label: 'Help',
    labelFor: 'Help with {page}',
    unread: 'What’s new has updates',
  },
  categories: {
    basics: { title: 'Basics', description: 'Find your way around and get set up.' },
    chat: { title: 'Chat', description: 'Conversations, files in them, and replies.' },
    work: { title: 'Files and documents', description: 'Upload, organise and write.' },
    personalize: { title: 'Appearance and accessibility', description: 'Themes, text size, motion and contrast.' },
    account: { title: 'Account and privacy', description: 'Signing in, your data and who sees what.' },
    other: { title: 'More', description: 'Everything else.' },
  },
  feedback: {
    title: 'Send feedback',
    description: 'Tell us what works, what doesn’t, and what you’d like next.',
    supportTitle: 'Contact support',
    supportDescription: 'Tell us what you need and how we can help. We read every message.',
    categories: {
      bug: { label: 'Something’s broken', description: 'An error, a crash, or something that doesn’t work.' },
      idea: { label: 'An idea', description: 'Something that would make {appName} better for you.' },
      praise: { label: 'Something I like', description: 'What works well, so we keep it that way.' },
      other: { label: 'Something else', description: 'A question, or anything that doesn’t fit above.' },
    },
    diagnostics: {
      label: 'Diagnostics',
      appVersion: 'App version',
      platform: 'Platform',
      os: 'System',
      locale: 'Language',
      route: 'Page',
      noRoute: 'None',
    },
    screenshot: {
      label: 'Screenshots',
      description: 'Optional. Up to {count} pictures of what you see.',
      add: 'Add a screenshot',
      uploading: 'Uploading',
      remove: 'Remove {name}',
      uploaded: '{name} added',
      failed: '{name} couldn’t be added',
      waiting: 'Wait for the screenshots to finish uploading.',
    },
    cancel: 'Cancel',
    sent: 'Thanks. Your feedback was sent.',
    failed: 'Your feedback wasn’t sent',
  },
  whatsNew: {
    title: 'What’s new',
    label: 'Release notes',
    errorTitle: 'Couldn’t load the release notes',
    picture: 'What’s new in {version}',
  },
  settings: {
    title: 'Help and feedback',
    helpCenter: 'Answers to common questions, searchable, for every part of {appName}.',
    whatsNew: 'Release notes for every version.',
    whatsNewUnread: 'Release notes for every version. There are notes you haven’t read.',
    feedback: 'Report a problem or share an idea.',
    support: 'Get help from a person.',
  },
  palette: {
    helpCenter: 'Open help',
    whatsNew: 'Show what’s new',
    feedback: 'Send feedback',
    keywords: {
      helpCenter: 'help support faq question how docs documentation',
      whatsNew: 'whats new release notes changelog updates version',
      feedback: 'feedback bug report problem idea suggestion support',
    },
  },
} as const;
