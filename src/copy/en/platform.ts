/**
 * Copy owned by the platform pieces of the shell (src/app): the language setting (capability `i18n`), the shell's
 * first-run tour (`tours`) and the developer panel for flags, analytics and tours (the Lab's Platform view).
 *
 * Also the developer platform's shared vocabulary: the public API's scopes (src/api/contract/scopes.ts), the event
 * catalog (src/api/contract/events.ts) and plugin permissions (src/api/contract/plugin-manifest.ts), in words. Shared by
 * the Developers and Integrations tabs, the consent screens and the plugin runtime, so a scope reads the same everywhere.
 * Consent wording rules: docs/design-bible/10-patterns.md › Consent and permissions.
 */
export const platform = {
  language: {
    title: 'Language',
    description: 'The language of the app, and how dates and numbers are written.',
    label: 'Language',
    note: 'The app reloads in the language you choose.',
    system: 'System default',
    /** Each language in its own language (the same in every catalog). */
    names: {
      en: 'English',
      de: 'Deutsch',
      ar: 'العربية',
      es: 'Español',
      pt: 'Português',
    },
  },
  tours: {
    label: 'Welcome tour',
    shell: {
      nav: {
        title: 'Your tabs',
        body: 'Everything in {appName} is one tab away. Pick a tab to go there.',
      },
      search: {
        title: 'Find anything',
        body: 'Search conversations and jump to any page or command from here.',
      },
      notifications: {
        title: 'Stay in the loop',
        body: 'Mentions, replies and updates collect here.',
      },
      account: {
        title: 'Your account',
        body: 'Your profile, settings and plan are behind your picture.',
      },
    },
  },
  dev: {
    flags: {
      title: 'Feature flags',
      description: 'Remote flags as the app’s engine answered them. Overrides apply on this device only.',
      label: 'Feature flags',
    },
    analytics: {
      title: 'Analytics',
      description: 'Events are recorded only after consent. Recent events on this device:',
      consent: 'Analytics consent',
      consentDescription: 'What a consent banner sets. Off records nothing.',
      empty: 'No events yet',
      emptyDescription: 'Grant consent and use the app: events show here.',
      label: 'Recent events',
      event: 'Event',
      props: 'Properties',
    },
    tours: {
      title: 'Tours',
      description: 'Tours show once per user. Reset them to see them again on the next page.',
      reset: 'Reset tours',
      done: 'Tours reset',
    },
  },
  /** API scopes: what a key, an OAuth app or an integration may do, as the person reads it on a consent screen. */
  scopes: {
    profileRead: { title: 'See your name and picture', description: 'Your profile, not your email or password.' },
    conversationsRead: {
      title: 'See your conversations',
      description: 'Their titles and who is in them, including shared ones.',
    },
    conversationsWrite: { title: 'Create and change conversations', description: 'Start, rename and archive them.' },
    messagesRead: { title: 'Read your messages', description: 'Everything you and the assistant wrote.' },
    messagesWrite: { title: 'Send messages for you', description: 'Messages appear under your name.' },
    filesRead: { title: 'See your files', description: 'Download any file you can open.' },
    filesWrite: { title: 'Add and change files', description: 'Upload, rename and move files.' },
    documentsRead: { title: 'Read your documents', description: 'Their text and versions.' },
    documentsWrite: { title: 'Edit your documents', description: 'Create, change and delete them.' },
    appsRead: { title: 'See your apps', description: 'Their content and data.' },
    appsWrite: { title: 'Change your apps', description: 'Edit, publish and delete them.' },
    webhooksManage: { title: 'Manage webhooks', description: 'Send your events to other services.' },
  },
  /** A machine name (a scope, an event type) shown as it is. */
  code: '{code}',
  scopeCode: '{scope}',
  /** The groups of a plugin's consent screen and details. */
  pluginGroups: {
    permissions: 'It can',
    adds: 'It adds',
    events: 'It listens for',
  },
  /** How scopes are grouped on consent screens and in pickers. */
  scopeAccess: {
    read: 'It can see',
    write: 'It can do',
  },
  scopeResources: {
    profile: 'Profile',
    conversations: 'Conversations',
    messages: 'Messages',
    files: 'Files',
    documents: 'Documents',
    apps: 'Apps',
    webhooks: 'Webhooks',
  },
  /** Plugin permissions, as the person reads them before installing one. */
  permissions: {
    storage: { title: 'Keep its own notes', description: 'Small settings and text it saves for you.' },
    notify: { title: 'Show short notices', description: 'A message in the corner of the screen.' },
    messagesRead: {
      title: 'Read messages you run it on',
      description: 'Only the message you choose, and new messages if it asks for message events.',
    },
    conversationsRead: { title: 'See the open conversation’s title', description: 'Not its messages.' },
    composerWrite: {
      title: 'Write into your message box',
      description: 'It can add text; only you can send it.',
    },
  },
  /** The plugin extension points, in words (a plugin's details list what it adds). */
  extensionPoints: {
    commands: 'Commands in the command palette',
    panels: 'Side panels',
    messageActions: 'Actions on messages',
    settingsSections: 'Settings',
    tools: 'Tools the assistant can use',
  },
  /** The event catalog. */
  events: {
    groups: {
      messages: 'Messages',
      conversations: 'Conversations',
      tasks: 'Tasks',
      files: 'Files',
      apps: 'Apps',
      integrations: 'Integrations',
    },
    types: {
      messageCreated: { title: 'Message created', description: 'Someone, or the assistant, wrote a message.' },
      messageUpdated: { title: 'Message edited', description: 'A message’s text changed.' },
      messageDeleted: { title: 'Message deleted', description: 'A message was removed.' },
      conversationCreated: { title: 'Conversation started', description: 'A new conversation exists.' },
      conversationShared: {
        title: 'Conversation shared',
        description: 'Someone shared a conversation with people or a link.',
      },
      taskAssigned: { title: 'Task assigned', description: 'A task got an assignee.' },
      taskCompleted: { title: 'Task completed', description: 'A task was marked done.' },
      fileUploaded: { title: 'File uploaded', description: 'A file finished uploading.' },
      appPublished: { title: 'App published', description: 'An app got a share link.' },
      integrationInstalled: { title: 'Integration installed', description: 'Someone installed an integration.' },
      integrationUninstalled: { title: 'Integration removed', description: 'Someone uninstalled an integration.' },
    },
    version: 'v{version}',
    webhooksOnly: 'Webhooks only',
    webhooksAndPlugins: 'Webhooks and plugins',
    needs: 'Plugins need “{permission}”',
  },
  // @gen:platform-copy (new keys go above this line)
} as const;
