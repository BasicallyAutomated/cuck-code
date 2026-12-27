/**
 * App lifecycle copy (CAPABILITIES.lifecycle): the service status (update required, maintenance, degraded service)
 * and the desktop app's updates. Tone: docs/design-bible/02-voice-and-copy.md (plain, calm, says what to do next).
 */
export const lifecycle = {
  status: {
    updateRequired: {
      title: 'Update {appName} to continue',
      description: 'This version ({version}) is no longer supported. Install the latest version to keep going.',
      action: 'Get the update',
      retry: 'Check again',
    },
    maintenance: {
      title: 'Down for maintenance',
      description: '{appName} is being updated. Some things may not work until it’s done.',
      descriptionUntil: '{appName} is being updated. Some things may not work until it’s done, around {time}.',
    },
    degraded: {
      title: 'Some things are slow right now',
      description: 'We’re looking into it. Your work is safe.',
    },
    details: 'Status page',
  },
  /** The desktop app's own updates (CAPABILITIES.lifecycle.autoUpdate). */
  update: {
    /** The toast once an update is downloaded and verified. */
    ready: 'Version {version} is ready',
    restart: 'Restart',
    settings: {
      title: 'Updates',
      channel: 'Update channel',
      channelDescription: 'Beta gets new versions first. They may be less stable.',
      stable: 'Stable',
      beta: 'Beta',
      /** Where the app cannot update itself (the web app, a mobile app). */
      notHere: 'This version of {appName} is updated for you.',
    },
  },
  // @gen:lifecycle-copy (desktop updates and later lifecycle copy go above this line)
} as const;
