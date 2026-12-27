/** Copy owned by the settings dialog (opened from the profile picture). Every user-visible string must come from the catalog. */
export const settings = {
  profile: {
    /** The picture's accessible name in the dialog's profile header. */
    picture: 'Picture of {name}',
  },
  /**
   * The dialog's navigation: eight groups, one shown at a time (src/features/settings/settings-groups.ts). Each title
   * and summary is a nav row; on a phone the summary is the list's second line.
   */
  groups: {
    label: 'Settings groups',
    general: { title: 'General', summary: 'Chat, notifications, help and version' },
    appearance: { title: 'Appearance & language', summary: 'Theme, zoom, accessibility and language' },
    ai: { title: 'AI accounts & models', summary: 'Your AI accounts, Claude Code and what the AI knows' },
    machines: { title: 'Machines & workers', summary: 'Computers that work for this app, and copies paired with it' },
    connections: { title: 'Connections', summary: 'Hub, Claude Code, MCP servers and your network' },
    data: { title: 'Projects & data', summary: 'Memory and imported conversations' },
    privacy: { title: 'Privacy & security', summary: 'Chat history, approvals and governance' },
    advanced: { title: 'Advanced', summary: 'Missing tools and plugin settings' },
  },
  nav: {
    /** The phone's group page: the chevron back to the list of groups. */
    back: 'All settings',
    /** A section's rows while its code loads (the skeleton's region). */
    loading: 'Loading {section}',
  },
  search: {
    label: 'Search settings',
    placeholder: 'Search settings',
    results: 'Matching settings',
    /** Where a result lives: "Connections › Hub connection". */
    path: '{group} › {section}',
    empty: 'No setting matches “{query}”',
    /**
     * The labels of settings whose own catalog loads with their section (the search never loads a section), listed by
     * the section's manifest `keywords`. Keep each the same words the section shows.
     */
    terms: {
      version: 'Version and build',
      themes: 'Brand themes',
      myAccounts: { add: 'Add an AI account', billedTo: 'Billed to', pools: 'Who pays for what' },
      claudeAccounts: {
        keys: 'Anthropic keys',
        signIn: 'Sign in to a Claude account',
        projects: 'The account each project runs as',
        rollover: 'When an account reaches its limit',
      },
      personalization: {
        aboutYou: 'What the AI should know about you',
        respond: 'How it should respond',
      },
      memory: { use: 'Use memory', review: 'Notes waiting for review' },
      approvals: {
        trust: 'Trust policies',
        modes: 'Coding permission modes',
        routing: 'Who approves what',
        expiry: 'When requests expire',
        oneTap: 'One-tap approvals',
      },
      uploadLimits: { size: 'Largest file to upload', import: 'Import size limit', quota: 'Storage quota' },
      mcpServers: { add: 'Add an MCP server', allowlists: 'Allowed tools', credentials: 'Server credentials' },
      credentials: {
        keys: 'API keys and tokens',
        logins: 'Logins and passwords',
        placeholders: 'Credential placeholders',
      },
      governance: {
        safety: 'Safety scans',
        costs: 'Costs by feature',
        tiers: 'Tier report',
        policy: 'AI policy',
        webSearch: 'Web search',
      },
      capabilityGaps: 'Tools the AI asked for',
      server: 'Connect to a server',
      accounts: {
        addPerson: 'Add a person',
        admins: 'Admins',
        resetPassword: 'Set someone’s password',
        members: 'Organization members',
        newOrganization: 'New organization',
        changePassword: 'Change your password',
        autohub: 'AutoHUB sign-in',
      },
      folders: { folder: 'Folder for each project', test: 'Test command' },
      network: 'Page password',
      swarm: { swarm: 'Swarm', pair: 'Pair another instance' },
      appLink: { link: 'Link to a hub', unlink: 'Unlink from the hub' },
      mcpConnections: { clients: 'MCP clients linking in', writes: 'Forbid write scopes' },
      import: 'Import from another app',
      help: { center: 'Help center', feedback: 'Send feedback' },
    },
  },
  /** Projects & data › Memory: the switch and a count; the notes themselves are in the Memory module. */
  memory: {
    summary: {
      one: '{notes} note, {review} waiting for review',
      other: '{notes} notes, {review} waiting for review',
    },
    manage: 'Manage memory',
    /** The notes list (Memory module, a project's or a machine's notes): the tabs' counts in words. */
    pinnedCount: '{count} pinned',
    reviewCount: '{count} waiting',
    /** A note's More menu (one per row). */
    row: {
      more: 'More actions: {excerpt}',
      history: 'History',
      pin: 'Pin',
      unpin: 'Unpin',
      edit: 'Edit',
      forget: 'Forget',
    },
  },
  appearance: {
    title: 'Look',
    description: 'Light, dark and zoom are saved on this device only.',
    theme: {
      label: 'Theme',
      description: 'Match your system, or always use light or dark.',
      system: 'System',
      light: 'Light',
      dark: 'Dark',
    },
    zoom: {
      label: 'Zoom',
      description: 'Make everything in the app larger or smaller.',
      level: '{percent}%',
      browser: 'Use your browser’s zoom to make everything larger or smaller.',
      browserTouch: 'Pinch to zoom, or change the text size in your browser settings.',
      shortcuts: 'Keyboard shortcuts',
      /** Drawn between the shortcuts (screen readers hear each one on its own). */
      separator: '·',
    },
  },
  /** Server-backed sections (General, Notifications, Data & privacy) share one load state. */
  account: {
    label: 'Account settings',
    /** Each section's rows are a region of their own, named apart when two share a group (General). */
    notificationsLabel: 'Notification settings',
    dataPrivacyLabel: 'Data & privacy settings',
    errorTitle: 'Couldn’t load your settings',
    saveFailed: 'Your change wasn’t saved',
  },
  general: {
    title: 'Chat',
    sendOnEnter: {
      label: 'Send with Enter',
      description: 'When off, Enter adds a new line and the send button sends.',
    },
    showTimestamps: {
      label: 'Show timestamps',
      description: 'Show the time next to each message.',
    },
    compactMessages: {
      label: 'Compact messages',
      description: 'Use less space between messages.',
    },
  },
  region: {
    title: 'Time zone',
    timeZone: {
      label: 'Time zone',
      description:
        'The time the agents, Claude Code and the app’s own notes use. It starts as this device’s; a change applies from the next reply.',
      failed: 'Could not save the time zone',
    },
  },
  notifications: {
    title: 'Notifications',
    desktop: {
      label: 'Desktop notifications',
      description: 'Get notified when a response finishes while the app is in the background.',
    },
    sound: {
      label: 'Notification sound',
      description: 'Play a sound with each notification.',
    },
  },
  dataPrivacy: {
    title: 'Data & privacy',
    saveHistory: {
      label: 'Save chat history',
      description: 'Keep your conversations so you can come back to them.',
    },
    shareUsageData: {
      label: 'Share usage data',
      description: 'Send anonymous usage statistics to help improve {appName}.',
    },
  },
  about: {
    title: 'About',
    name: '{appName}',
    version: 'Version {version}',
    build: 'Build {build}',
    licences: {
      /** The About section's button, and the dialog it opens. */
      open: 'Open-source licences',
      title: 'Open-source licences',
      description:
        '{appName} is built with open-source software. These notices list each package with its licence and copyright.',
      /** The loading/error/empty region's accessible name. */
      label: 'Licence notices',
      /** The scrollable notice text's accessible name. */
      text: 'Third-party software notices',
      errorTitle: 'Couldn’t load the licence notices',
      empty: {
        title: 'No notices to show',
        description: 'This build came without its licence notices.',
      },
    },
  },
} as const;
