/**
 * Copy owned by the Integrations tab (src/features/integrations, CAPABILITIES.integrations and plugins): the
 * directory, installing with consent, configuring and removing, and the installed plugins with dev mode. Scope and
 * permission names are the `platform` module's. Tone: docs/design-bible/02-voice-and-copy.md; consent:
 * docs/design-bible/10-patterns.md › Consent and permissions.
 */
export const integrations = {
  /** Data (a name, a publisher) shown as it is. */
  data: '{value}',
  viewsLabel: 'Integrations',
  loadingView: 'Loading…',
  none: {
    title: 'Integrations are off',
    description: 'This app doesn’t offer integrations or plugins.',
  },
  views: {
    directory: 'Directory',
    plugins: 'Plugins',
  },
  common: {
    actions: 'Actions for {name}',
    details: 'Open details',
    install: 'Install',
    configure: 'Settings',
    uninstall: 'Uninstall',
    installed: 'Installed',
    needsAttention: 'Needs attention',
    kind: { service: 'Integration', plugin: 'Plugin' },
    saveFailed: 'Your change wasn’t saved',
    installFailed: 'It couldn’t be installed',
    uninstallFailed: 'It couldn’t be removed',
  },
  categories: {
    all: 'All categories',
    communication: 'Communication',
    productivity: 'Productivity',
    developer: 'Developer tools',
    files: 'Files',
    sales: 'Sales',
    analytics: 'Analytics',
  },
  directory: {
    regionLabel: 'Integrations directory',
    listLabel: 'Integrations',
    errorTitle: 'Couldn’t load the directory',
    filters: 'Filter integrations',
    search: 'Search integrations',
    searchPlaceholder: 'Search by name or publisher',
    category: 'Category',
    show: 'Show',
    showAll: 'All',
    showInstalled: 'Installed',
    count: { one: '{count} integration', other: '{count} integrations' },
    empty: {
      title: 'No integrations match',
      description: 'Try other words, or another category.',
    },
  },
  sheet: {
    regionLabel: 'Integration details',
    errorTitle: 'Couldn’t load this integration',
    about: 'About',
    access: 'What it can do',
    accessGranted: 'What you allowed',
    settings: 'Settings',
    noSettings: 'It has no settings.',
    installedOn: 'Installed',
  },
  consent: {
    notes: {
      remove: 'You can remove it at any time in Integrations.',
      service: 'It acts through the API with only these scopes. It never sees your password.',
      plugin: 'It runs in a sandbox: it can’t see your password, your other data or the rest of the app.',
      unverified: 'We haven’t checked this publisher. Only install it if you trust them.',
    },
    allow: 'Allow and install',
  },
  configure: {
    title: '{name} settings',
    submit: 'Save',
    required: 'Fill in {field}.',
  },
  uninstallConfirm: {
    title: 'Uninstall {name}?',
    description: 'It loses access right away, and its settings are deleted.',
    confirm: 'Uninstall',
  },
  installedToast: 'Installed {name}',
  uninstalled: 'Uninstalled {name}',
  saved: 'Saved {name}',
  plugins: {
    regionLabel: 'Installed plugins',
    listLabel: 'Your plugins',
    errorTitle: 'Couldn’t load your plugins',
    intro: 'Plugins add commands, panels and message actions. Each runs in a sandbox with only the access it lists.',
    empty: {
      title: 'No plugins installed',
      description: 'Install one from the directory.',
    },
    enabled: 'On',
    enabledDescription: 'Off: its commands, panels and actions disappear until you turn it back on.',
    version: 'Version {version}',
    unavailable: 'Plugins can’t run in this version of the app.',
    dev: {
      title: 'Dev mode',
      description:
        'Try a plugin before you publish it: choose its manifest (JSON) and its bundle (JS). It runs here only, until you reload.',
      choose: 'Manifest and bundle',
      loaded: 'Loaded {name} in dev mode',
      remove: 'Unload',
      badge: 'Dev',
      missing: 'Choose both a manifest.json and a bundle .js file.',
      tooBig: 'The bundle is larger than 200 KB.',
      invalid: { one: 'The manifest has {count} problem', other: 'The manifest has {count} problems' },
    },
  },
} as const;
