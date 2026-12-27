/** Copy owned by the app shell (S5). `{appName}` is injected automatically from the brand. */
export const shell = {
  skipToContent: 'Skip to main content',
  primaryNav: 'Primary',
  routes: {
    chat: 'Chat',
    lab: 'Lab',
    agents: 'Agents',
    code: 'Code',
    integrations: 'Integrations',
    approvals: 'Approvals',
    fleet: 'Machines',
    attention: 'Attention',
    databases: 'Databases',
    shared: 'Shared chat',
    // @gen:route-titles
    settings: 'Settings',
    gallery: 'Component gallery',
    // Reach (capability group `reach`): a deep link on its way, and the share target's picker.
    link: 'Opening link',
    share: 'Share to…',
  },
  pageTitle: '{page} – {appName}',
  /** Settings sections (src/app/governance): governance for the one person, and the tools agents missed (L.11). */
  governance: { title: 'Governance', missingTools: 'Missing tools' },
  /** Settings sections of accounts (phase 2f, src/app/accounts; capability `code.localMode`): their titles. */
  accounts: { people: 'People', organization: 'Organization', password: 'Sign-in methods' },
  /** Compact bottom tabs with more features than fit: the last tab opens a sheet listing the rest. */
  navMore: {
    label: 'More',
    title: 'More destinations',
  },
  /** Commands every nav feature contributes (the command palette lists them). */
  commands: {
    goTo: 'Go to {page}',
  },
  /** The Linux desktop app's right-click menu on text (src/app/shell/NativeTextMenu.tsx). */
  textMenu: {
    label: 'Text',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select all',
  },
  /** The sidebar slot: a column on wide screens, a drawer on narrow ones. */
  sidebar: {
    /** Expanded layout: shows/hides the column (state is conveyed by aria-expanded). */
    toggle: 'Toggle sidebar',
    /** Medium/compact: opens the sidebar drawer. */
    open: 'Open sidebar',
  },
  /** The signed-in user's picture: at the rail's foot (medium/expanded) or the header's end (compact). */
  account: {
    /** Visible label under the picture in the rail. */
    navLabel: 'Profile',
    /** Accessible name of the picture control: what it opens (and whose it is, once the profile has loaded). */
    open: 'Profile and settings',
    openNamed: '{name}: profile and settings',
    /** The account menu's item that opens the settings dialog. */
    settings: 'Settings',
    /** Inside AutoHUB: the account menu's setting that hides AutoHUB's header, sidebar and dock (ticked while on). */
    fullscreen: 'Full screen',
    /**
     * Accounts (phase 2e, capability `code.localMode`): the account menu starts with the organizations this device can
     * act in, the one it acts in ticked; choosing another reloads the app in it. The person's own one is "Personal".
     */
    personal: 'Personal',
    /** A shared organization in the account menu: its name (data). */
    organization: '{name}',
    /**
     * Accounts phase 5: the menu's headings. One per AutoHUB deployment the person has a business of (its name, data),
     * then this app's own organizations under "This {appName}" (only when some AutoHUB's are there too).
     */
    hub: '{name} · AutoHUB',
    thisApp: 'This {appName}',
    /** The picture's accessible name while this device acts in a shared organization. */
    openNamedIn: '{name} in {account}: profile and settings',
  },
  back: 'Back',
  loadingPage: 'Loading page',
  notFound: {
    title: 'Page not found',
    heading: 'This page doesn’t exist',
    description: 'The address may be mistyped, or the page may have moved.',
    action: 'Go to {page}',
  },
  /**
   * A page someone was offered and is not any more, under its own title, instead of "not found" (a feature's
   * `nav.notShown`; its link is notFound.action). The Machines page once someone's last machine is unassigned.
   */
  notShown: {
    machines: {
      heading: 'You don’t have any machines now',
      description: 'An admin decides who uses each machine.',
    },
  },
  /** A page failed to render; the shell (navigation) stays usable. */
  pageError: {
    title: 'This page couldn’t be shown',
  },
  /** The whole app failed to render (root error boundary): no shell around it. */
  appError: {
    title: '{appName} ran into a problem',
    description: 'Reloading usually fixes this.',
    reload: 'Reload',
  },
  /** Paged item collections (library, workspace). */
  collection: {
    loadMore: 'Load more',
    end: 'You’ve reached the end of the list.',
    loadMoreFailed: 'Couldn’t load more items',
  },
  boot: {
    noscript: '{appName} needs JavaScript to run.',
    failed: '{appName} could not start. Reload to try again.',
  },
  /** The ⌘K command palette (capability `commandPalette`). */
  palette: {
    label: 'Command palette',
    placeholder: 'Search or jump to…',
    /** The rail control's visible label. */
    navLabel: 'Search',
    /** The control's accessible name (rail and compact header). */
    open: 'Search and commands',
    groups: {
      goTo: 'Go to',
      commands: 'Commands',
      actions: 'Actions',
    },
    actions: {
      newChat: 'New chat',
      themeDark: 'Switch to the dark theme',
      themeLight: 'Switch to the light theme',
      settings: 'Open settings',
      shortcuts: 'Show keyboard shortcuts',
    },
    /** Extra search words for the actions (space-separated; not shown). */
    keywords: {
      newChat: 'conversation start compose message',
      theme: 'appearance dark light mode colour color',
      settings: 'preferences options account profile',
      shortcuts: 'keys keyboard hotkeys help',
    },
    /** Search sources the shell itself contributes. */
    sources: {
      conversations: 'Conversations',
      projects: 'Projects',
      memories: 'Memory notes',
      knowledgeBases: 'Knowledge bases',
    },
  },
  /** The keyboard shortcuts help ("?"), listing the shortcut registry. */
  shortcuts: {
    title: 'Keyboard shortcuts',
    description: 'Shortcuts work anywhere in {appName} unless you are typing in a field.',
    listLabel: 'Keyboard shortcuts',
    /** Between two chords for one action ("Ctrl+= or Ctrl++"). */
    or: 'or',
    /** Between the keys of a sequence ("G then I"). */
    then: 'then',
    names: {
      palette: 'Open the command palette',
      help: 'Show keyboard shortcuts',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      zoomReset: 'Reset zoom',
    },
  },
  /** The notification center (capability `notifications`). */
  notifications: {
    /** The panel's title. */
    title: 'Notifications',
    /** The bell's short visible label in the rail (the rail is narrow; its name below contains it). */
    navLabel: 'Activity',
    /** The bell's accessible name (its unread count is its description). */
    open: 'Notifications',
    /** The rail bell's accessible name: it must contain the visible label. */
    openRail: 'Activity and notifications',
    listLabel: 'Notifications',
    regionLabel: 'Notifications',
    errorTitle: 'Couldn’t load your notifications',
    empty: {
      title: 'You’re all caught up',
      description: 'New mentions, replies and messages will show here.',
    },
    markAllRead: 'Mark all as read',
    markFailed: 'Couldn’t mark notifications as read',
    /** A new notification arrived (announced politely). */
    arrived: 'New notification: {title}',
    unreadCount: {
      one: '{count} unread notification',
      other: '{count} unread notifications',
    },
    /** The device settings section (OS notifications). */
    settings: {
      title: 'System notifications',
      label: 'Show system notifications',
      description: 'On this device, show new notifications outside {appName} while it is in the background.',
      denied: 'Notifications are blocked for {appName}. Allow them in your browser or system settings, then try again.',
      unsupported: 'System notifications aren’t available here.',
      requestFailed: 'Notifications weren’t allowed',
    },
  },
  /** The offline shell's update toast (capability `offline.shellCache`): a new deploy has installed and waits. */
  update: {
    ready: 'A new version is ready',
    reload: 'Reload',
  },
} as const;
