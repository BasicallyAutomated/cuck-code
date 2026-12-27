/**
 * The developer platform's vocabulary as the library's parts take it: API scopes, plugin permissions and catalog
 * events turned into ScopeList groups (consent screens, details) and CheckboxGroup options (pickers), with the words
 * from the `platform` copy module. Shared behaviour (src/app), because the Developers tab, the Integrations tab and the
 * plugin runtime all show them and features never import each other. No visuals here.
 */
import {
  API_SCOPE_SPECS,
  EVENT_CATALOG,
  EVENT_GROUPS,
  PLUGIN_EXTENSION_POINTS,
  PLUGIN_PERMISSION_SPECS,
  type ApiScope,
  type ApiScopeSpec,
  type EventType,
  type PluginManifest,
} from '../../api/contract/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import type { CheckboxOptionGroup, IconName, ScopeGroup, ScopeSpec } from '@cuckcode/ui';

const RESOURCE_ICONS: Readonly<Record<ApiScopeSpec['resource'], IconName>> = {
  profile: 'user',
  conversations: 'routeChat',
  messages: 'message',
  files: 'file',
  documents: 'document',
  apps: 'routeApps',
  webhooks: 'webhook',
};

type ScopeEntry = (typeof API_SCOPE_SPECS)[number];

const scopeSpecOf = (spec: ScopeEntry): ScopeSpec => ({
  id: spec.scope,
  title: t(`platform.scopes.${spec.key}.title`),
  description: t(`platform.scopes.${spec.key}.description`),
  icon: RESOURCE_ICONS[spec.resource],
  sensitive: spec.sensitive,
  code: spec.scope,
});

/** What a set of scopes allows, as "It can see" / "It can do" groups (empty groups are left out by ScopeList). */
export function scopeGroups(scopes: readonly ApiScope[]): readonly ScopeGroup[] {
  const ordered = API_SCOPE_SPECS.filter((spec) => scopes.includes(spec.scope));
  return (['read', 'write'] as const).map((access) => ({
    id: access,
    title: t(`platform.scopeAccess.${access}`),
    scopes: ordered.filter((spec) => spec.access === access).map(scopeSpecOf),
  }));
}

/** Every scope as a picker option, grouped by what it is about; sensitive ones carry a badge. */
export function scopeOptionGroups(): readonly CheckboxOptionGroup<ApiScope>[] {
  const resources = [...new Set(API_SCOPE_SPECS.map((spec) => spec.resource))];
  return resources.map((resource) => ({
    id: resource,
    title: t(`platform.scopeResources.${resource}`),
    options: API_SCOPE_SPECS.filter((spec) => spec.resource === resource).map((spec) => ({
      value: spec.scope,
      label: t(`platform.scopes.${spec.key}.title`),
      description: t('platform.scopeCode', { scope: spec.scope }),
      ...(spec.sensitive ? { badge: { label: t('ui.scopeItem.sensitive'), tone: 'warning' as const } } : {}),
    })),
  }));
}

type EventEntry = (typeof EVENT_CATALOG)[number];

const eventEntry = (type: EventType): EventEntry =>
  EVENT_CATALOG.find((entry) => entry.type === type) ?? EVENT_CATALOG[0];

/** The catalog's title of an event type. */
export const eventTitle = (type: EventType): CopyText => t(`platform.events.types.${eventEntry(type).key}.title`);

export const eventDescription = (type: EventType): CopyText =>
  t(`platform.events.types.${eventEntry(type).key}.description`);

/** The events a webhook (or a plugin) may subscribe to, grouped, each named by its type in monospace. */
export function eventOptionGroups(audience: 'webhooks' | 'plugins'): readonly CheckboxOptionGroup<EventType>[] {
  return EVENT_GROUPS.map((group) => ({
    id: group,
    title: t(`platform.events.groups.${group}`),
    options: EVENT_CATALOG.filter((spec) => spec.group === group && spec[audience]).map((spec) => ({
      value: spec.type,
      label: t('platform.code', { code: spec.type }),
      description: eventTitle(spec.type),
      mono: true,
    })),
  })).filter((group) => group.options.length > 0);
}

/** What a plugin may do (its permissions) and where it plugs in (its extension points), for consent and details. */
export function pluginGroups(manifest: PluginManifest): readonly ScopeGroup[] {
  return [
    {
      id: 'permissions',
      title: t('platform.pluginGroups.permissions'),
      scopes: manifest.permissions.map((permission) => {
        const spec = PLUGIN_PERMISSION_SPECS[permission];
        return {
          id: permission,
          title: t(`platform.permissions.${spec.key}.title`),
          description: t(`platform.permissions.${spec.key}.description`),
          sensitive: spec.sensitive,
          code: permission,
        };
      }),
    },
    {
      id: 'adds',
      title: t('platform.pluginGroups.adds'),
      scopes: PLUGIN_EXTENSION_POINTS.filter((point) => (manifest.contributes[point]?.length ?? 0) > 0).map(
        (point) => ({
          id: point,
          title: t(`platform.extensionPoints.${point}`),
          icon: 'plugin' as const,
          description: t('platform.code', {
            code: (manifest.contributes[point] ?? [])
              .map((entry) => ('title' in entry ? entry.title : entry.name))
              .join(', '),
          }),
        }),
      ),
    },
    ...(manifest.events === undefined || manifest.events.length === 0
      ? []
      : [
          {
            id: 'events',
            title: t('platform.pluginGroups.events'),
            scopes: manifest.events.map((type) => ({
              id: type,
              title: eventTitle(type),
              icon: 'event' as const,
              code: type,
            })),
          },
        ]),
  ];
}
