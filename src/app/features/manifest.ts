/**
 * The feature manifest — what one feature folder contributes to the app. Every `src/features/<id>/feature.ts`
 * exports `feature = defineFeature({ … })`; src/app/features/registry.ts lists them and config/features.ts picks
 * which are enabled (and in what nav order). The router, the primary nav, the settings dialog and the command list
 * are DERIVED from the enabled manifests (src/app/features/derive.ts): never list a tab anywhere else.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import type { NotificationSubject, SettingsGroupId } from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import { loadCopy, type PlainCopyKey } from '../../copy/index.ts';
import type { LayoutClass } from '../../lib/layout.ts';
import type { Platform } from '../../platform/types.ts';
import type { IconName } from '@cuckcode/ui/internal/Icon/names.ts';
import type { RouteId } from '../route-paths.ts';
import type { AccountAccess } from '../shell/account/account-access-types.ts';
import type { TourDefinition } from '../tours/types.ts';
import type { WorkbenchModule } from '../workbench/module.ts';
import type { FeatureSessionChat } from '../session-chat/types.ts';

/** A lazily loaded module exporting `Component` (react-router object-form lazy; also used for settings sections). */
export type LazyComponentModule = () => Promise<{ readonly Component: ComponentType }>;

export interface FeatureRoute<Id extends RouteId = RouteId> {
  /** A key of ROUTE_SEGMENTS (src/app/route-paths.ts), which holds the URL segment (rename a URL there). */
  readonly id: Id;
  /** The page's title: document title, the shell's page handle. Usually `shell.routes.<id>`. */
  readonly titleKey: PlainCopyKey;
  /** `() => import('./route.tsx')` — the route module exports `Component`. */
  readonly load: LazyComponentModule;
  /** One optional trailing URL param (`chat/:conversationId?`): the same page with or without it. */
  readonly optionalParam?: string;
  /** Only routed in dev and e2e builds (`__DEV_SURFACES__`); guard `load` with the flag too (tests/unit/shell/dev-routes). */
  readonly devOnly?: boolean;
  /**
   * The page registers a ShellSidebar with this label on expanded layouts. The shell reserves that column while
   * the route's module loads on a cold start (PageFallback), so the page arrives without moving the main area
   * sideways (Cumulative Layout Shift, `pnpm check:vitals`).
   */
  readonly sidebarKey?: PlainCopyKey;
}

export interface FeatureNav {
  readonly icon: IconName;
  /** The nav label. Usually the main route's title key. */
  readonly titleKey: PlainCopyKey;
  /**
   * Higher = more important. Nav ORDER is config order; priority only decides which tabs keep a slot in the
   * compact bottom bar when there are more than COMPACT_NAV_MAX_TABS (the rest go to the "More" sheet).
   */
  readonly navPriority: number;
  /** Pinned to the rail's bottom edge, above the profile picture (the Lab). Bottom tabs ignore it. */
  readonly end?: boolean;
  /**
   * A secondary destination (Admin, Integrations, Developers): not on the rail, which keeps at most seven places
   * (A2.40, UI-SPEC § 2.2), but in the account menu at its foot. On compact it is one of the "More" sheet's entries.
   */
  readonly secondary?: boolean;
  /**
   * Whether the signed-in person is offered the destination (src/app/shell/account/account-access.ts; the Machines
   * tab: `adminsOrMachineHolders`, src/app/shell/account/admins-only.ts); absent: everyone. Not offered: no nav entry, no "Go to"
   * nor other palette command of the feature, no idle prefetch, and its pages answer the not-found page (the shell's
   * PageGate). While who is asking is unknown it is not offered. The engine still checks every request.
   */
  readonly shown?: (access: AccountAccess) => boolean;
  /**
   * What its pages say, instead of the not-found page, to someone `shown` turns away who was offered them before (the
   * Machines tab: someone whose last machine was unassigned, AccountAccess.hadMachines): see FeatureNavNotShown.
   */
  readonly notShown?: FeatureNavNotShown;
  /**
   * A count on the destination (unread mail): see FeatureNavBadge. Leave it out while its capability is off (`…
   * ? defineNavBadge(…) : undefined`): no request is made then.
   */
  readonly badge?: FeatureNavBadge;
}

/**
 * A feature's pages for someone its `nav.shown` turns away, when `when` holds for them: a heading and a sentence instead
 * of "This page doesn't exist", and a link to another tab (`back`; the default tab where that one is not enabled), under
 * the page's own title. Its words are start-up catalog keys (the feature's own catalog never loads for them).
 */
export interface FeatureNavNotShown {
  readonly when: (access: AccountAccess) => boolean;
  /** What is missing, in its tile over the heading (the tab's own icon, usually). */
  readonly icon: IconName;
  readonly headingKey: PlainCopyKey;
  readonly descriptionKey: PlainCopyKey;
  readonly back: RouteId;
}

/**
 * A number on a feature's nav destination, read from one of the feature's queries: give the page's own `queryKey`
 * and the same request (`load`), so the badge and the page share one cache entry and one request. The shell runs it
 * while the feature ships (on every page), shows `count(data)` when positive (NavItem's badge: a bare number on screen,
 * "99+" past 99, described for assistive technology), and refetches it when a realtime `resource.changed` matches
 * `refetchOn` (and after a `realtime.resync`). Build it with `defineNavBadge`.
 */
export interface FeatureNavBadge {
  readonly queryKey: QueryKey;
  readonly load: (api: ApiClient, signal: AbortSignal) => Promise<unknown>;
  readonly count: (data: unknown) => number;
  readonly refetchOn?: (resource: string) => boolean;
}

/** Types a badge by its data (`count` reads what `load` answers). */
export function defineNavBadge<Data>(badge: {
  readonly queryKey: QueryKey;
  readonly load: (api: ApiClient, signal: AbortSignal) => Promise<Data>;
  readonly count: (data: Data) => number;
  readonly refetchOn?: (resource: string) => boolean;
}): FeatureNavBadge {
  return {
    queryKey: badge.queryKey,
    load: badge.load,
    // The shell hands `count` exactly what `load` answered (the same query), so the narrowing holds.
    count: (data) => badge.count(data as Data),
    ...(badge.refetchOn === undefined ? {} : { refetchOn: badge.refetchOn }),
  };
}

export type { SettingsGroupId } from '../../api/contract/index.ts';

/**
 * A section the feature adds to the settings dialog. The dialog shows one group at a time (its navigation lists the
 * groups, src/features/settings/settings-groups.ts); only the open group's sections load, mount and fetch.
 */
export interface FeatureSettingsSection {
  /** Anchor id, unique across features: prefix it with the feature id (`chat-drafts`). */
  readonly id: string;
  /** The section heading (the dialog renders it around the component). */
  readonly titleKey: PlainCopyKey;
  /** The group it shows in. Absent: Advanced (tests/unit/settings/settings-groups.test.ts asks every built-in one). */
  readonly group?: SettingsGroupId;
  /** Ascending sort key among the sections of its group. */
  readonly order: number;
  /**
   * The labels of the settings inside it, for the dialog's search (which never loads a section). Start-up keys only
   * (src/copy/en/core.ts): a tab's own catalog may not have loaded when someone searches.
   */
  readonly keywords?: readonly PlainCopyKey[];
  /** Whether it is offered on this platform (a desktop-only section answers false on the web); absent: always. */
  readonly available?: (platform: Platform) => boolean;
  /**
   * Whether the signed-in person is offered it (src/app/shell/account/account-access.ts: this app's admins, the
   * managers of the organization the device acts in, anyone signed in); absent: everyone. Like `available`, a section
   * not shown is not listed, searched or mounted; the engine still checks every request it makes.
   */
  readonly shown?: (access: AccountAccess) => boolean;
  /** `() => import('./SettingsSection.tsx')` exporting `Component`: the section's rows (SettingRow, …). */
  readonly load: LazyComponentModule;
}

/** What a command does. Paths come from `paths.*` (src/app/route-paths.ts). */
export interface NavigateAction {
  readonly kind: 'navigate';
  readonly to: string;
}
export type CommandAction = NavigateAction;

/** A command palette entry. Every nav feature also gets a derived "Go to <title>" command (no need to declare it). */
export interface FeatureCommand {
  /** Unique across features: prefix it with the feature id (`chat.new`). */
  readonly id: string;
  readonly titleKey: PlainCopyKey;
  readonly icon: IconName;
  /** Extra search words (a copy string of space-separated words, so they are translated with the rest). */
  readonly keywordsKey?: PlainCopyKey;
  readonly action: CommandAction;
}

/**
 * A kind of notification the feature raises. With `subject` and `open`, the notification center opens the
 * feature's item when the user picks a notification about it (`AppNotification.subject.kind === subject`): the
 * feature owns its paths, so removing it only leaves its notifications unopenable.
 */
export interface FeatureNotificationKind {
  /** Unique across features: prefix it with the feature id (`chat.mention`). */
  readonly id: string;
  readonly titleKey: PlainCopyKey;
  readonly icon: IconName;
  /** The `NotificationSubject.kind` this feature opens (`task`). */
  readonly subject?: string;
  /** Where a notification about `subject` leads (a path from `paths.*`). */
  readonly open?: (subject: NotificationSubject) => string;
}

/** One item a search source found: data to show, and what choosing it does. */
export interface SearchResult {
  /** Unique within its source. */
  readonly id: string;
  /** Data (a conversation's title), shown as-is. */
  readonly title: string;
  /** Secondary data shown after the title (a preview, a folder). */
  readonly hint?: string;
  readonly icon?: IconName;
  readonly action: CommandAction;
}

/**
 * What a feature lets the command palette search (⌘K; capability `commandPalette`). The palette calls `search`
 * after a short pause in typing with the trimmed query (never empty), a signal that aborts when the query changes
 * or the palette closes, and the API client; it lists the results under `titleKey`, unfiltered (the source decides
 * what matches). A failure only leaves this source's group out. Keep it fast: ask the server, or filter a small
 * cached list (src/app/shell/command-palette/sources.ts has an example).
 */
export interface FeatureSearchSource {
  /** Unique across features: prefix it with the feature id (`chat.conversations`). */
  readonly id: string;
  /** The palette group's label. */
  readonly titleKey: PlainCopyKey;
  readonly search: (query: string, signal: AbortSignal, api: ApiClient) => Promise<readonly SearchResult[]>;
}

/** What a feature's `prefetch` gets: the app's query client and API client, and the layout now. */
export interface PrefetchContext {
  readonly queryClient: QueryClient;
  readonly api: ApiClient;
  /** Some pages fetch per layout (the calendar's phone view fetches a whole week). */
  readonly layout: LayoutClass;
}

/**
 * Warms the main route's PRIMARY query (what its first screen shows) before the user arrives: return
 * `queryClient.query(…)` / `queryClient.infiniteQuery(…)` with the very options the page's hook uses (one
 * `queries.ts` next to the hooks owns them, so the key and the request cannot drift apart). Both answer from the
 * cache while it is fresh. It runs when the user shows intent to open the tab (src/app/prefetch: hover, focus,
 * touch), never for the page on screen. Keep it to what the first screen needs, and leave out a switched-off
 * capability's query (`CAPABILITIES.x.y ? … : null`). A rejection is the prefetcher's to log: the failure stays in
 * the cache, and the page shows its error state with Retry as usual.
 */
export type FeaturePrefetch = (context: PrefetchContext) => Promise<unknown>;

/**
 * A layer a feature keeps over the whole app while it ships, whatever page is open (an ongoing call that floats over
 * other tabs, a call ringing): its component is lazy-loaded once the shell is idle and rendered after the pages, so
 * it survives navigation. It renders nothing until it has something to show. Gate it on its capability where the
 * manifest lists it (`CAPABILITIES.x.y ? [overlay] : []`), so a switched-off one is never loaded.
 */
export interface FeatureOverlay {
  /** Unique across features: prefix it with the feature id (`chat.calls`). */
  readonly id: string;
  readonly load: () => Promise<{ readonly Overlay: ComponentType }>;
}

/** What a feature's shell tool gets: where it draws, and whether its page is the one on screen. */
export interface FeatureShellToolProps {
  readonly placement: 'rail' | 'header';
  /** The feature's page is the one on screen (the rail marks it current). */
  readonly current?: boolean;
}

/**
 * A destination the shell shows beside Notifications while the feature ships (the approvals inbox): the rail at its
 * foot, compact (no rail) as a page-header button. Its component is lazy-loaded (it shows once it arrives, and draws
 * on every page, so keep it small); the words it shows on arrival are in the start-up catalog
 * (src/copy/en/<id>.manifest.ts). Gate it on its capability where the manifest lists it. The feature owns it, so
 * removing the feature removes it: nothing in the shell names it.
 */
export interface FeatureShellTool {
  readonly load: () => Promise<{ readonly Tool: ComponentType<FeatureShellToolProps> }>;
}

export interface FeatureManifest<Id extends RouteId = RouteId> {
  /** The folder name, and the id of the feature's main route (a key of ROUTE_SEGMENTS). */
  readonly id: Id;
  /** The feature's routes. The FIRST is the main route (id = the feature id): nav and "Go to" link there. */
  readonly routes: readonly [FeatureRoute<Id>, ...FeatureRoute[]];
  /**
   * The feature's own catalog, loaded with its code: `() => import('../../copy/en/<id>.ts')`. Every lazy part the
   * manifest lists (its routes, settings sections, overlays) waits for it, so the start-up bundle carries none of a
   * tab's page copy. Strings the manifest itself shows (commands, section titles) stay in the start-up catalog
   * (src/copy/en/<id>.manifest.ts). Omit it for a feature whose copy is all in the start-up catalog (the chat).
   */
  readonly copy?: () => Promise<Readonly<Record<string, unknown>>>;
  /** Omit for a feature without a tab (reachable by link only). */
  readonly nav?: FeatureNav;
  readonly settingsSections?: readonly FeatureSettingsSection[];
  readonly commands?: readonly FeatureCommand[];
  readonly notificationKinds?: readonly FeatureNotificationKind[];
  /** Command palette search sources (results grouped under each source's title). */
  readonly search?: readonly FeatureSearchSource[];
  /** Warms the main route's primary query on intent (see FeaturePrefetch). `pnpm new:feature` scaffolds it. */
  readonly prefetch?: FeaturePrefetch;
  /** App-wide layers (see FeatureOverlay). */
  readonly overlays?: readonly FeatureOverlay[];
  /** Its button beside Notifications (see FeatureShellTool). */
  readonly shellTool?: FeatureShellTool;
  /**
   * The one chat's surface, offered to other features' pages (src/app/session-chat): a session's conversation drawn
   * whole. The first enabled feature that offers one is the app's. Gate it on its capability.
   */
  readonly sessionChat?: FeatureSessionChat;
  /**
   * Coach-mark tours of the feature's pages (capability `tours.enabled`): each runs once per user when its page
   * shows and its anchors (`TourAnchor` ids) are on it (src/app/tours, docs/recipes/add-a-tour.md).
   */
  readonly tours?: readonly TourDefinition[];
  /**
   * Help articles about the feature's pages (help/<id>.md file names), best first: the "?" in their header opens the
   * first (capability `help.contextual`) and the help center lists them under "About this page". Articles whose front
   * matter names the feature (`features: <id>`) follow, so this list only needs the ones to put first.
   */
  readonly help?: readonly string[];
  /**
   * The deep links the feature answers (capability `reach.deepLinks`, src/app/deep-links): `/l/<kind>/<value>…` on
   * the web and `<brand-slug>://<kind>/<value>…` in the desktop app open the path `to` builds. A removed feature's
   * links land on the not-found page.
   */
  readonly links?: readonly FeatureLink[];
  /**
   * The feature's workbench modules (src/app/workbench): AI-management surfaces (assistants, memory, evals…) the app
   * places where config/workbench.ts says — the Lab, this feature's page, their own tab, Settings, the admin console,
   * or nowhere. List each behind its switches and its placement (`CAPABILITIES.x.y && WORKBENCH.<id> !== 'off' ?
   * [module] : []`) so a switched-off module's code drops out. Recipe: docs/recipes/add-a-workbench-module.md.
   */
  readonly workbench?: readonly WorkbenchModule[];
}

/**
 * One kind of deep link: a stable, shareable address for a feature's item that does not change when its route's URL
 * does. The router (src/app/deep-links) accepts only a known `kind` with exactly `params.length` values, each a plain
 * id (letters, digits, `-`, `_`, `.`, `~`), and only an in-app path from `to`: nothing else ever navigates.
 */
export interface FeatureLink<Param extends string = string> {
  /** Unique across features, the link's first segment: lowercase letters and hyphens (`conversation`). */
  readonly kind: string;
  /** The names of the values after the kind, in order (`['conversationId', 'messageId']`). */
  readonly params: readonly [Param, ...Param[]];
  /** The in-app path for the values (from `paths.*` or the feature's own path builders). */
  readonly to: (values: Readonly<Record<Param, string>>) => string;
}

/** Identity helper that types a link's `to` by its params (`values.conversationId` is a string). */
export function defineLink<const Param extends string>(link: FeatureLink<Param>): FeatureLink {
  return link;
}

/** `load`, after the feature's catalog: the module once both are there. */
function withCopy<M>(load: () => Promise<M>, copy: () => Promise<Readonly<Record<string, unknown>>>): () => Promise<M> {
  // The catalog first: a module may read its copy while it loads (`const LABEL = t(…)`). Its chunk is small, and a cold
  // load of the tab's URL has both chunks on the way already (the route-preload script starts them with the entry).
  return () => loadCopy(copy).then(load);
}

/**
 * Type-checks a manifest (and keeps its id literal). With `copy`, each lazy part it lists (routes, settings sections,
 * overlays, workbench modules) loads the feature's catalog alongside its code.
 */
export function defineFeature<const Id extends RouteId>(manifest: FeatureManifest<Id>): FeatureManifest<Id> {
  const { copy } = manifest;
  if (copy === undefined) return manifest;
  const [main, ...others] = manifest.routes;
  return {
    ...manifest,
    routes: [
      { ...main, load: withCopy(main.load, copy) },
      ...others.map((route) => ({ ...route, load: withCopy(route.load, copy) })),
    ],
    ...(manifest.settingsSections === undefined
      ? {}
      : {
          settingsSections: manifest.settingsSections.map((section) => ({
            ...section,
            load: withCopy(section.load, copy),
          })),
        }),
    ...(manifest.overlays === undefined
      ? {}
      : { overlays: manifest.overlays.map((overlay) => ({ ...overlay, load: withCopy(overlay.load, copy) })) }),
    ...(manifest.workbench === undefined
      ? {}
      : { workbench: manifest.workbench.map((module) => ({ ...module, load: withCopy(module.load, copy) })) }),
    ...(manifest.sessionChat === undefined
      ? {}
      : { sessionChat: { ...manifest.sessionChat, load: withCopy(manifest.sessionChat.load, copy) } }),
  };
}
