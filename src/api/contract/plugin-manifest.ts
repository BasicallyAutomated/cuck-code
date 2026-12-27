/**
 * The plugin manifest: what a plugin IS (id, version, name, publisher), what it may do (permissions) and where it
 * plugs in (extension points). The public, stable mirror of the app's internal feature manifests
 * (src/app/features/manifest.ts): a feature declares routes, commands and settings sections; a plugin declares
 * commands, side panels, message actions, settings sections and chat tools, and the app derives everything from that
 * declaration (src/app/plugins). Nothing a plugin does is undeclared.
 *
 * A plugin's code runs only in the apps sandbox (an opaque-origin frame, or the user-content origin APPS_ORIGIN;
 * packages/ui/src/Plugins/PluginFrame), and reaches the app only through the plugin bridge, which checks every request against
 * `permissions` before anything runs. `validatePluginManifest` (./plugin-validate.ts) is the gate: a server runs it
 * before it lists a plugin, the app runs it again before it loads one (dev mode included).
 *
 * Stability: `PLUGIN_MANIFEST_VERSION` names this shape. Additions are optional fields; anything else is a new
 * version, and the validator keeps accepting the old ones it can still run.
 */
import type { EventType } from './events.ts';

export const PLUGIN_MANIFEST_VERSION = 1;

/**
 * What a plugin may ask the app for. Each unlocks bridge methods (packages/ui/src/Plugins/PluginFrame/protocol.ts):
 *  - `storage`: its own small key-value store (`plugin.storage.*`), kept by the server per plugin and person;
 *  - `notify`: a short notice in the app (`plugin.ui.notify`);
 *  - `messages.read`: the text of the message a message action runs on, and message events;
 *  - `conversations.read`: the open conversation's title and id, and conversation events;
 *  - `composer.write`: put text into the chat composer (never sends: the person does).
 */
export const PLUGIN_PERMISSIONS = [
  'storage',
  'notify',
  'messages.read',
  'conversations.read',
  'composer.write',
] as const;
export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];

/** Each permission's copy key (`platform.permissions.<key>`) and whether consent screens call it out. */
export const PLUGIN_PERMISSION_SPECS = {
  storage: { key: 'storage', sensitive: false },
  notify: { key: 'notify', sensitive: false },
  'messages.read': { key: 'messagesRead', sensitive: true },
  'conversations.read': { key: 'conversationsRead', sensitive: false },
  'composer.write': { key: 'composerWrite', sensitive: false },
} as const satisfies Readonly<Record<PluginPermission, { readonly key: string; readonly sensitive: boolean }>>;

/** Icons a plugin may name for its contributions (the app maps each to its own icon set). */
export const PLUGIN_ICONS = ['plugin', 'note', 'count', 'sparkle', 'link', 'search', 'chart', 'check'] as const;
export type PluginIcon = (typeof PLUGIN_ICONS)[number];

/** A ⌘K palette command. Running it calls the plugin's `onCommand(id)` handler. */
export interface PluginCommandContribution {
  readonly id: string;
  readonly title: string;
  readonly icon?: PluginIcon;
}

/** A side panel the plugin draws in its own frame (`renderPanel(id)`), opened beside the page. */
export interface PluginPanelContribution {
  readonly id: string;
  readonly title: string;
  readonly icon?: PluginIcon;
}

/** An entry in a message's More menu. Its handler gets the message (its text only with `messages.read`). */
export interface PluginMessageActionContribution {
  readonly id: string;
  readonly title: string;
  readonly icon?: PluginIcon;
  /** Which messages offer it (default both). */
  readonly roles?: readonly ('user' | 'assistant')[];
}

/**
 * The settings dialog's groups (its navigation, in this order): every section, built in or a plugin's, sits in one.
 * The app's list (src/features/settings/settings-groups.ts) gives each its icon, title and one-line summary.
 */
export const SETTINGS_GROUP_IDS = [
  'general',
  'appearance',
  'ai',
  'machines',
  'connections',
  'data',
  'privacy',
  'advanced',
] as const;
export type SettingsGroupId = (typeof SETTINGS_GROUP_IDS)[number];

/** A section in the settings dialog, drawn by the plugin in its own frame (`renderSettings(id)`). */
export interface PluginSettingsContribution {
  readonly id: string;
  readonly title: string;
  /** The settings group it shows in; absent: Advanced. */
  readonly group?: SettingsGroupId;
}

/** A JSON Schema object for a tool's input (types, properties, required: the subset models take). */
export interface PluginToolInputSchema {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
}

/**
 * A tool the assistant may call. The backend's agent loop offers it to the model and routes the call to the app, which
 * runs the plugin's `onTool(name)` handler in the sandbox and sends the result back
 * (docs/recipes/write-a-plugin.md › Chat tools).
 */
export interface PluginToolContribution {
  /** snake_case, unique in the plugin; the model sees `<plugin id>__<name>`. */
  readonly name: string;
  readonly description: string;
  readonly inputSchema: PluginToolInputSchema;
}

/** The extension points, each optional. */
export interface PluginContributions {
  readonly commands?: readonly PluginCommandContribution[];
  readonly panels?: readonly PluginPanelContribution[];
  readonly messageActions?: readonly PluginMessageActionContribution[];
  readonly settingsSections?: readonly PluginSettingsContribution[];
  readonly tools?: readonly PluginToolContribution[];
}

export type PluginExtensionPoint = keyof PluginContributions;

export const PLUGIN_EXTENSION_POINTS = [
  'commands',
  'panels',
  'messageActions',
  'settingsSections',
  'tools',
] as const satisfies readonly PluginExtensionPoint[];

export interface PluginManifest {
  readonly manifestVersion: typeof PLUGIN_MANIFEST_VERSION;
  /** Lowercase letters, digits, dots and hyphens (`acme.word-count`); unique in the directory. */
  readonly id: string;
  /** Semantic version (`1.2.0`). */
  readonly version: string;
  readonly name: string;
  readonly publisher: string;
  readonly description: string;
  readonly permissions: readonly PluginPermission[];
  /** Catalog events it handles (`onEvent(type)`), each also needing its `pluginPermission`. */
  readonly events?: readonly EventType[];
  readonly contributes: PluginContributions;
}

/** Limits the validator enforces. */
export const PLUGIN_LIMITS = {
  id: 64,
  name: 40,
  publisher: 60,
  description: 200,
  title: 40,
  toolDescription: 300,
  /** Contributions per extension point. */
  perPoint: 10,
  /** The bundle's source, in characters. */
  bundle: 200_000,
} as const;

/** The manifest's outline as JSON Schema, for OpenAPI (validatePluginManifest is the full rule set). */
export function pluginManifestJsonSchema(): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    description:
      'A plugin manifest (src/api/contract/plugin-manifest.ts); validatePluginManifest is the full rule set.',
    required: ['manifestVersion', 'id', 'version', 'name', 'publisher', 'description', 'permissions', 'contributes'],
    properties: {
      manifestVersion: { const: PLUGIN_MANIFEST_VERSION },
      id: { type: 'string', pattern: PLUGIN_ID_PATTERN.source },
      version: { type: 'string' },
      name: { type: 'string', maxLength: PLUGIN_LIMITS.name },
      publisher: { type: 'string', maxLength: PLUGIN_LIMITS.publisher },
      description: { type: 'string', maxLength: PLUGIN_LIMITS.description },
      permissions: { type: 'array', items: { enum: [...PLUGIN_PERMISSIONS] } },
      events: { type: 'array', items: { type: 'string' } },
      contributes: { type: 'object' },
    },
  };
}

export const PLUGIN_ID_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
export const PLUGIN_CONTRIBUTION_ID_PATTERN = /^[a-z][a-z0-9-]*$/;
export const PLUGIN_TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
export const PLUGIN_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
