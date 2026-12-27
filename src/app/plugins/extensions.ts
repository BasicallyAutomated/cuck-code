/**
 * The extension-point registry: what the loaded plugins contribute, derived from their manifests and nothing else —
 * the plugin twin of src/app/features/derive.ts (features declare routes, nav, commands and settings sections; the app
 * derives the shell from them). The shell's palette reads `commands`, the chat reads `messageActions`, the plugin host
 * reads `panels`, the settings dialog reads `settingsSections`, the tool registry reads `tools`. Each entry carries
 * its plugin's id, so running it goes to that plugin's sandbox only.
 *
 * Pure and light (types, a map, one function): a part of the app that shows contributions imports this, never a
 * plugin's code.
 */
import type {
  PluginIcon,
  PluginManifest,
  PluginMessageActionContribution,
  PluginToolInputSchema,
  SettingsGroupId,
} from '../../api/contract/index.ts';
import type { IconName } from '@cuckcode/ui';

/** Where a loaded plugin came from: installed for the person (the plugins API), or loaded in dev mode. */
export type PluginOrigin = 'installed' | 'dev';

/** A plugin the app runs (installed and enabled, or dev-loaded). */
export interface LoadedPlugin {
  readonly id: string;
  readonly manifest: PluginManifest;
  readonly origin: PluginOrigin;
}

/** The app's icon for each icon a manifest may name. */
export const PLUGIN_ICON_NAMES: Readonly<Record<PluginIcon, IconName>> = {
  plugin: 'plugin',
  note: 'note',
  count: 'wordCount',
  sparkle: 'assistant',
  link: 'link',
  search: 'search',
  chart: 'blockChart',
  check: 'check',
};

interface ExtensionBase {
  /** Unique across plugins: `<plugin id>:<contribution id>`. */
  readonly key: string;
  readonly pluginId: string;
  /** The plugin's name (data), for "Quick note — Open quick note" in lists. */
  readonly pluginName: string;
  /** The contribution's id (a tool's name). */
  readonly id: string;
  /** Data: the manifest's title. */
  readonly title: string;
}

export interface CommandExtension extends ExtensionBase {
  readonly icon: IconName;
}

export interface PanelExtension extends ExtensionBase {
  readonly icon: IconName;
}

export interface MessageActionExtension extends ExtensionBase {
  readonly icon: IconName;
  readonly roles: NonNullable<PluginMessageActionContribution['roles']>;
}

export interface SettingsSectionExtension extends ExtensionBase {
  /** The settings group it shows in (the manifest's `group`, else Advanced). */
  readonly group: SettingsGroupId;
}

export interface ToolExtension extends ExtensionBase {
  /** The name the model sees: `<plugin id>__<tool name>`, dots and hyphens as underscores. */
  readonly qualifiedName: string;
  readonly description: string;
  readonly inputSchema: PluginToolInputSchema;
}

export interface ExtensionRegistry {
  readonly commands: readonly CommandExtension[];
  readonly panels: readonly PanelExtension[];
  readonly messageActions: readonly MessageActionExtension[];
  readonly settingsSections: readonly SettingsSectionExtension[];
  readonly tools: readonly ToolExtension[];
}

export const EMPTY_REGISTRY: ExtensionRegistry = {
  commands: [],
  panels: [],
  messageActions: [],
  settingsSections: [],
  tools: [],
};

const iconOf = (icon: PluginIcon | undefined): IconName => PLUGIN_ICON_NAMES[icon ?? 'plugin'];

/** The model-facing name of a plugin's tool. */
export const qualifiedToolName = (pluginId: string, name: string): string =>
  `${pluginId.replace(/[.-]/gu, '_')}__${name}`;

/** Everything the plugins contribute, in plugin order then manifest order. */
export function deriveExtensions(plugins: readonly LoadedPlugin[]): ExtensionRegistry {
  const base = (plugin: LoadedPlugin, id: string, title: string): ExtensionBase => ({
    key: `${plugin.id}:${id}`,
    pluginId: plugin.id,
    pluginName: plugin.manifest.name,
    id,
    title,
  });
  return {
    commands: plugins.flatMap((plugin) =>
      (plugin.manifest.contributes.commands ?? []).map((entry) => ({
        ...base(plugin, entry.id, entry.title),
        icon: iconOf(entry.icon),
      })),
    ),
    panels: plugins.flatMap((plugin) =>
      (plugin.manifest.contributes.panels ?? []).map((entry) => ({
        ...base(plugin, entry.id, entry.title),
        icon: iconOf(entry.icon),
      })),
    ),
    messageActions: plugins.flatMap((plugin) =>
      (plugin.manifest.contributes.messageActions ?? []).map((entry) => ({
        ...base(plugin, entry.id, entry.title),
        icon: iconOf(entry.icon),
        roles: entry.roles ?? ['user', 'assistant'],
      })),
    ),
    settingsSections: plugins.flatMap((plugin) =>
      (plugin.manifest.contributes.settingsSections ?? []).map((entry) => ({
        ...base(plugin, entry.id, entry.title),
        group: entry.group ?? 'advanced',
      })),
    ),
    tools: plugins.flatMap((plugin) =>
      (plugin.manifest.contributes.tools ?? []).map((entry) => ({
        ...base(plugin, entry.name, entry.name),
        qualifiedName: qualifiedToolName(plugin.id, entry.name),
        description: entry.description,
        inputSchema: entry.inputSchema,
      })),
    ),
  };
}
