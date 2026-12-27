/**
 * The plugin runtime's copy (src/app/plugins, CAPABILITIES.plugins): what the app says around plugins, wherever their
 * contributions show. A plugin's own words (titles, notices) are data, shown through `plugins.data`.
 * Tone: docs/design-bible/02-voice-and-copy.md.
 */
export const plugins = {
  /** A plugin's own text (a title, a notice): shown as it is. */
  data: '{value}',
  /** A plugin's notice (toast title; its text is the description). */
  notice: '{plugin}',
  failed: '{plugin} couldn’t do that. Try again, or turn the plugin off in Integrations.',
  /** The side panel's title. */
  panelTitle: '{panel} · {plugin}',
  /** Under a plugin's settings section title. */
  settingsBy: 'From the {plugin} plugin',
  /** The palette's group of plugin commands. */
  paletteGroup: 'Plugins',
} as const;
