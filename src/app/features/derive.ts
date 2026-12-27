/**
 * Pure derivations from feature manifests + an enabled list (config/features.ts in the app; any list in tests):
 * routes, nav entries, settings sections, commands, the default route and the compact bottom-tab split.
 * Nothing here reads globals, so a test can prove "disable X → no X route, nav item, section or command".
 */
import type { FeatureSessionChat } from '../session-chat/types.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import { t, type CopyText, type PlainCopyKey } from '../../copy/index.ts';
import type { IconName } from '@cuckcode/ui/internal/Icon/names.ts';
import { paths, pickDefaultRoute, ROUTE_SEGMENTS, type RouteId } from '../route-paths.ts';
import { moduleAddress } from '../workbench/addresses.ts';
import {
  ADMIN_HOST,
  LAB_HOST,
  placeModules,
  type PlacedModule,
  type WorkbenchPlacements,
} from '../workbench/placement.ts';
import { DEFAULT_WORKBENCH_PAGES, expandManifests, type WorkbenchPages } from '../workbench/synthesize.ts';
import type { AccountAccess } from '../shell/account/account-access-types.ts';
import type {
  CommandAction,
  FeatureManifest,
  FeatureNavBadge,
  FeatureNavNotShown,
  FeatureNotificationKind,
  FeatureOverlay,
  FeaturePrefetch,
  FeatureRoute,
  FeatureSearchSource,
  FeatureSettingsSection,
  FeatureShellTool,
  LazyComponentModule,
} from './manifest.ts';

/** One primary-nav destination (rail, bottom tabs, the "More" sheet). */
export interface NavEntry {
  /** The feature id (also its main route id) — the shell's page id for aria-current. */
  readonly id: string;
  /** The main route's path: `paths.route(id)` (DeriveOptions.pathOf). */
  readonly to: string;
  readonly icon: IconName;
  readonly titleKey: PlainCopyKey;
  readonly navPriority: number;
  readonly end: boolean;
  /** In the account menu instead of on the rail (the manifest's `nav.secondary`). */
  readonly secondary: boolean;
  /** A count on the destination (the manifest's `nav.badge`). */
  readonly badge?: FeatureNavBadge;
  /** Who is offered it (the manifest's `nav.shown`); absent: everyone. */
  readonly shown?: (access: AccountAccess) => boolean;
}

/** Who is offered the destination, page or command (its `shown`; absent: everyone). */
export type ShownTo = (access: AccountAccess) => boolean;

/** The ones of `items` `access` is offered (nav entries, commands): each by its `shown`, absent: everyone. */
export function shownTo<T extends { readonly shown?: ShownTo }>(items: readonly T[], access: AccountAccess): T[] {
  return items.filter((item) => item.shown?.(access) ?? true);
}

/** A command title: a plain catalog key, or "Go to {page}" for a page title key. */
export type CommandTitle = { readonly key: PlainCopyKey } | { readonly goTo: PlainCopyKey };

/** A command as the palette lists it (declared by a feature, or derived "Go to" for each nav feature). */
export interface AppCommand {
  readonly id: string;
  readonly featureId: RouteId;
  readonly title: CommandTitle;
  readonly icon: IconName;
  readonly keywordsKey?: PlainCopyKey;
  readonly action: CommandAction;
  /** Who is offered it: its feature's `nav.shown` (a place some people are not shown has no command for them). */
  readonly shown?: ShownTo;
}

export interface AppSettingsSection extends FeatureSettingsSection {
  readonly featureId: RouteId;
}

export interface AppNotificationKind extends FeatureNotificationKind {
  readonly featureId: RouteId;
}

export interface AppSearchSource extends FeatureSearchSource {
  readonly featureId: RouteId;
}

export interface AppShellTool extends FeatureShellTool {
  readonly featureId: RouteId;
}

/** What the prefetcher (src/app/prefetch) can start for one routed page: its code, and its feature's data. */
export interface PrefetchTarget {
  readonly routeId: RouteId;
  /** The first URL segment the route answers to (ROUTE_SEGMENTS). */
  readonly segment: string;
  readonly load: LazyComponentModule;
  /** The feature's `prefetch`, on its main route only. */
  readonly prefetch?: FeaturePrefetch;
}

export interface DerivedFeatures {
  /** Enabled feature ids, in config (nav) order. */
  readonly ids: readonly RouteId[];
  /** Every enabled feature's routes, minus dev-only ones when dev surfaces are off. */
  readonly routes: readonly FeatureRoute[];
  readonly nav: readonly NavEntry[];
  /** Sorted by `order` (ties: config order). */
  readonly settingsSections: readonly AppSettingsSection[];
  readonly commands: readonly AppCommand[];
  readonly notificationKinds: readonly AppNotificationKind[];
  /** The command palette's search sources, in config order. */
  readonly searchSources: readonly AppSearchSource[];
  /** One per routed feature route (a disabled feature has none, so nothing of it is ever prefetched). */
  readonly prefetchTargets: readonly PrefetchTarget[];
  /**
   * The pages offered to some people only: every route of a feature whose nav entry has `shown` (the Machines tab:
   * this app's admins). Anyone else gets the not-found page there (the shell's PageGate).
   */
  readonly pageGates: ReadonlyMap<string, ShownTo>;
  /**
   * What those pages say, instead of not-found, to someone turned away who was offered them before (a feature's
   * `nav.notShown`: the Machines page for someone whose last machine was unassigned), by route id.
   */
  readonly pageNotShown: ReadonlyMap<string, FeatureNavNotShown>;
  /** Where `/` lands: the preferred feature if enabled, else the first enabled nav feature. */
  readonly defaultRoute: FeatureRoute;
  /** The enabled features' app-wide layers, in config order. */
  readonly overlays: readonly AppOverlay[];
  /** The enabled features' buttons beside Notifications (FeatureShellTool), in config order. */
  readonly shellTools: readonly AppShellTool[];
  /**
   * The enabled features' workbench modules that show, with where (src/app/workbench), in config/workbench.ts order.
   * Their tab routes, settings sections and commands are in the lists above already.
   */
  readonly workbench: readonly PlacedModule[];
  /** The one chat's surface (src/app/session-chat): the first enabled feature's that offers one; null: none. */
  readonly sessionChat: FeatureSessionChat | null;
}

/** A feature's app-wide layer, with its feature. */
export interface AppOverlay extends FeatureOverlay {
  readonly featureId: RouteId;
}

export interface DeriveOptions {
  /** `__DEV_SURFACES__` in the app. */
  readonly devSurfaces: boolean;
  /** DEFAULT_FEATURE in the app. */
  readonly preferredDefault: RouteId;
  /** A feature's main-route path. Default `paths.route` (tests with synthetic ids pass their own). */
  readonly pathOf?: (id: RouteId) => string;
  /** A route's first URL segment. Default ROUTE_SEGMENTS (tests with synthetic ids pass their own). */
  readonly segmentOf?: (id: RouteId) => string;
  /** Where each workbench module wants to be. Default config/workbench.ts (the app passes its dev override on top). */
  readonly placements?: WorkbenchPlacements;
  /** The pages a placed module's route loads (a test seam). */
  readonly workbenchPages?: WorkbenchPages;
}

function assertUnique(kind: string, ids: readonly string[]): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new Error(`features: duplicate ${kind} id ${id}`);
    seen.add(id);
  }
}

function manifestsOf<Id extends RouteId>(
  registry: Readonly<Record<Id, FeatureManifest>>,
  enabled: readonly Id[],
): FeatureManifest[] {
  assertUnique('feature', enabled);
  return enabled.map((id) => {
    const manifest = registry[id];
    if (manifest.id !== id || manifest.routes[0].id !== id) throw new Error(`features: manifest ${id} has a wrong id`);
    return manifest;
  });
}

/** Everything the app derives from its features. `registry` maps id → manifest; `enabled` is the ordered list. */
export function deriveFeatures<Id extends RouteId>(
  registry: Readonly<Record<Id, FeatureManifest>>,
  enabled: readonly Id[],
  {
    devSurfaces,
    preferredDefault,
    pathOf = paths.route,
    segmentOf = (id) => ROUTE_SEGMENTS[id],
    placements = WORKBENCH,
    workbenchPages = DEFAULT_WORKBENCH_PAGES,
  }: DeriveOptions,
): DerivedFeatures {
  const enabledManifests = manifestsOf(registry, enabled);
  const shippedIds: readonly string[] = enabled;
  const workbench = placeModules(
    enabledManifests.map((manifest) => ({ owner: manifest.id, modules: manifest.workbench ?? [] })),
    {
      placements,
      devSurfaces,
      hosts: { lab: shippedIds.includes(LAB_HOST), admin: shippedIds.includes(ADMIN_HOST) },
    },
  );
  const manifests = expandManifests(enabledManifests, workbench, workbenchPages);
  const routes = manifests.flatMap((manifest) =>
    manifest.routes.filter((route) => devSurfaces || route.devOnly !== true),
  );
  assertUnique(
    'route',
    routes.map((route) => route.id),
  );
  const routed = new Set(routes.map((route) => route.id));

  const nav: NavEntry[] = [];
  const goTo: AppCommand[] = [];
  for (const manifest of manifests) {
    if (manifest.nav === undefined || !routed.has(manifest.id)) continue;
    const to = pathOf(manifest.id);
    const { icon, titleKey, navPriority } = manifest.nav;
    const { badge, shown } = manifest.nav;
    nav.push({
      id: manifest.id,
      to,
      icon,
      titleKey,
      navPriority,
      end: manifest.nav.end === true,
      secondary: manifest.nav.secondary === true,
      ...(badge === undefined ? {} : { badge }),
      ...(shown === undefined ? {} : { shown }),
    });
    goTo.push({
      id: `${manifest.id}.goTo`,
      featureId: manifest.id,
      title: { goTo: titleKey },
      icon,
      action: { kind: 'navigate', to },
      ...(shown === undefined ? {} : { shown }),
    });
  }
  // A feature some people are not shown (its `nav.shown`): its every page and command say so too.
  const gateOf = new Map<RouteId, ShownTo>(
    manifests.flatMap((manifest) =>
      manifest.nav?.shown === undefined ? [] : [[manifest.id, manifest.nav.shown] as const],
    ),
  );
  const pageGates = new Map<string, ShownTo>(
    manifests.flatMap((manifest) => {
      const gate = gateOf.get(manifest.id);
      return gate === undefined ? [] : manifest.routes.map((route) => [route.id, gate] as const);
    }),
  );
  const pageNotShown = new Map<string, FeatureNavNotShown>(
    manifests.flatMap((manifest) => {
      const notShown = manifest.nav?.notShown;
      return notShown === undefined || !gateOf.has(manifest.id)
        ? []
        : manifest.routes.map((route) => [route.id, notShown] as const);
    }),
  );

  const declared = manifests.flatMap((manifest) =>
    (manifest.commands ?? []).map(({ titleKey, ...command }): AppCommand => {
      const shown = gateOf.get(manifest.id);
      return {
        ...command,
        featureId: manifest.id,
        title: { key: titleKey },
        ...(shown === undefined ? {} : { shown }),
      };
    }),
  );
  const commands = [...goTo, ...declared, ...workbenchCommands(workbench)];
  assertUnique(
    'command',
    commands.map((command) => command.id),
  );

  const settingsSections = manifests
    .flatMap((manifest) => (manifest.settingsSections ?? []).map((section) => ({ ...section, featureId: manifest.id })))
    // Array.prototype.sort is stable: equal orders keep config order.
    .sort((a, b) => a.order - b.order);
  assertUnique(
    'settingsSection',
    settingsSections.map((section) => section.id),
  );

  const notificationKinds = manifests.flatMap((manifest) =>
    (manifest.notificationKinds ?? []).map((kind) => ({ ...kind, featureId: manifest.id })),
  );

  const searchSources = manifests.flatMap((manifest) =>
    (manifest.search ?? []).map((source) => ({ ...source, featureId: manifest.id })),
  );
  assertUnique(
    'searchSource',
    searchSources.map((source) => source.id),
  );

  const prefetchTargets = manifests.flatMap((manifest) =>
    manifest.routes
      .filter((route) => routed.has(route.id))
      .map((route): PrefetchTarget => ({
        routeId: route.id,
        segment: segmentOf(route.id),
        load: route.load,
        ...(route.id === manifest.id && manifest.prefetch !== undefined ? { prefetch: manifest.prefetch } : {}),
      })),
  );

  const overlays = manifests.flatMap((manifest) =>
    (manifest.overlays ?? []).map((overlay): AppOverlay => ({ ...overlay, featureId: manifest.id })),
  );
  assertUnique(
    'overlay',
    overlays.map((overlay) => overlay.id),
  );

  const shellTools = manifests.flatMap((manifest): AppShellTool[] =>
    manifest.shellTool === undefined ? [] : [{ ...manifest.shellTool, featureId: manifest.id }],
  );

  const navIds = nav.map((entry) => entry.id as RouteId);
  const defaultId = pickDefaultRoute(navIds.length > 0 ? navIds : [...routed], preferredDefault);
  const defaultRoute = routes.find((route) => route.id === defaultId);
  if (defaultRoute === undefined) throw new Error('features: enable at least one routed feature');

  return {
    ids: [...enabled],
    routes,
    nav,
    settingsSections,
    commands,
    notificationKinds,
    searchSources,
    prefetchTargets,
    pageGates,
    pageNotShown,
    defaultRoute,
    overlays,
    shellTools,
    workbench,
    sessionChat: manifests.find((manifest) => manifest.sessionChat !== undefined)?.sessionChat ?? null,
  };
}

/**
 * The palette entries of the placed modules: "Go to <module>" for each one not in its own tab (a tab gets it from
 * its nav entry), and the module's own commands; every path from where the module lives now.
 */
function workbenchCommands(workbench: readonly PlacedModule[]): AppCommand[] {
  return workbench.flatMap((placed) => {
    const { module, owner } = placed;
    const goTo: AppCommand[] =
      placed.placement === 'tab'
        ? []
        : [
            {
              id: `${module.id}.goTo`,
              featureId: owner,
              title: { goTo: module.titleKey },
              icon: module.icon,
              action: { kind: 'navigate', to: moduleAddress(placed) },
            },
          ];
    const own = (module.commands ?? []).map(({ titleKey, params, ...command }): AppCommand => ({
      ...command,
      featureId: owner,
      title: { key: titleKey },
      action: { kind: 'navigate', to: moduleAddress(placed, params) },
    }));
    return [...goTo, ...own];
  });
}

export interface CompactNavSplit {
  /** In the bottom bar, in nav order. */
  readonly tabs: readonly NavEntry[];
  /** In the "More" sheet, in nav order (empty = no More tab). */
  readonly more: readonly NavEntry[];
}

/**
 * The rail's places (medium/expanded, A2.40, UI-SPEC § 2.2): the primary entries in config order, the `end` ones (the
 * Lab) after them at its foot. The secondary ones (`nav.secondary`) are in the account menu instead.
 */
export function railNav(entries: readonly NavEntry[]): readonly NavEntry[] {
  return [
    ...entries.filter((entry) => !entry.secondary && !entry.end),
    ...entries.filter((entry) => !entry.secondary && entry.end),
  ];
}

/**
 * Bottom tabs: up to `maxTabs` entries show as tabs. With more, the `maxTabs - 1` highest `navPriority` entries
 * (ties: nav order) keep a tab and the rest move to the "More" sheet, which takes the last slot.
 */
export function splitCompactNav(entries: readonly NavEntry[], maxTabs: number): CompactNavSplit {
  if (entries.length <= maxTabs) return { tabs: entries, more: [] };
  const slots = Math.max(1, maxTabs - 1);
  const kept = new Set(
    entries
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => b.entry.navPriority - a.entry.navPriority || a.index - b.index)
      .slice(0, slots)
      .map(({ entry }) => entry),
  );
  return { tabs: entries.filter((entry) => kept.has(entry)), more: entries.filter((entry) => !kept.has(entry)) };
}

/** A command's title as text. */
export function commandTitle(title: CommandTitle): CopyText {
  return 'goTo' in title ? t('shell.commands.goTo', { page: t(title.goTo) }) : t(title.key);
}
