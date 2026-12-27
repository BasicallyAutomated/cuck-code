/**
 * Placed modules as manifest parts, so the rest of the derivation (src/app/features/derive.ts: router, nav, settings
 * dialog, prefetch) needs no special case:
 *
 *  - every module gets a route at its own segment (`/<module>`): its tab's page when placed `'tab'` (with a nav entry
 *    and its prefetch), else a redirect to wherever it lives — so a bookmark from when it was a tab still lands;
 *  - a module placed `'settings'` becomes one of its owner's settings sections.
 *
 * Each part sits right after its owner, so a promoted tab follows its owner in the nav. Lab, owner and admin
 * placements need nothing more here (those hosts list their modules themselves: ./hosts.ts), but a host page without
 * a `prefetch` of its own warms its first module's.
 */
import { createElement, type ComponentType } from 'react';
import type { SettingsGroupId } from '../../api/contract/index.ts';
import type { PlainCopyKey } from '../../copy/index.ts';
import type { FeatureManifest, FeatureSettingsSection, LazyComponentModule } from '../features/manifest.ts';
import { settingsSectionId } from './addresses.ts';
import { inLabOrder } from './groups.ts';
import type { PlacedWhere, WorkbenchPanelProps } from './module.ts';
import { LAB_HOST, type PlacedModule } from './placement.ts';

/** A module's settings section sorts here among its group's sections (before Personalization). */
export const WORKBENCH_SETTINGS_ORDER = 35;

/**
 * The settings group each module goes in if a build places it `'settings'` (any of them can be: `pnpm workbench:place
 * <module> settings`). Every module names one, so none ever lands in Advanced by accident: a module missing here fails
 * tests/unit/settings/settings-groups.test.ts.
 */
export const WORKBENCH_SETTINGS_GROUPS: Partial<Readonly<Record<string, SettingsGroupId>>> = {
  runs: 'ai',
  assistants: 'ai',
  prompts: 'ai',
  compare: 'ai',
  tools: 'ai',
  connectors: 'connections',
  spaces: 'data',
  knowledge: 'data',
  // Beside memory's switch and count.
  memory: 'data',
  evals: 'advanced',
  experiments: 'advanced',
  traces: 'advanced',
  platform: 'advanced',
  models: 'ai',
  accounts: 'ai',
  myAccounts: 'ai',
  myClaudeAccounts: 'ai',
  myHarnesses: 'ai',
  spend: 'ai',
};

/** The labels the settings search finds in a module's section (start-up copy), for the modules that have them. */
const WORKBENCH_SETTINGS_KEYWORDS: Partial<Readonly<Record<string, readonly PlainCopyKey[]>>> = {
  myAccounts: [
    'settings.search.terms.myAccounts.add',
    'settings.search.terms.myAccounts.billedTo',
    'settings.search.terms.myAccounts.pools',
  ],
  memory: ['settings.search.terms.memory.review'],
  myClaudeAccounts: [
    'settings.search.terms.claudeAccounts.keys',
    'settings.search.terms.claudeAccounts.signIn',
    'settings.search.terms.claudeAccounts.projects',
    'settings.search.terms.claudeAccounts.rollover',
  ],
};

const workbenchSettings = (id: string): Pick<FeatureSettingsSection, 'group' | 'keywords'> => {
  const group = WORKBENCH_SETTINGS_GROUPS[id];
  const keywords = WORKBENCH_SETTINGS_KEYWORDS[id];
  return { ...(group === undefined ? {} : { group }), ...(keywords === undefined ? {} : { keywords }) };
};

/** A promoted tab's default compact bottom-bar priority: below every built-in tab (it goes to "More" first). */
export const WORKBENCH_TAB_PRIORITY = 1;

/** The pages a placed module needs (a test seam: the defaults load ./WorkbenchTabPage.tsx and ./WorkbenchRedirect.tsx). */
export interface WorkbenchPages {
  readonly tab: (placed: PlacedModule) => LazyComponentModule;
  readonly redirect: (placed: PlacedModule) => LazyComponentModule;
  readonly section: (placed: PlacedModule) => LazyComponentModule;
}

const PLACED = new WeakMap<ComponentType<WorkbenchPanelProps>, Map<PlacedWhere, ComponentType>>();

/** The module's Panel told where it is: a component the hosts can render without props (one per Panel and place). */
function placedPanel(Panel: ComponentType<WorkbenchPanelProps>, placement: PlacedWhere): ComponentType {
  const made = PLACED.get(Panel) ?? new Map<PlacedWhere, ComponentType>();
  PLACED.set(Panel, made);
  const known = made.get(placement);
  if (known !== undefined) return known;
  function PlacedPanel() {
    return createElement(Panel, { placement });
  }
  made.set(placement, PlacedPanel);
  return PlacedPanel;
}

export const DEFAULT_WORKBENCH_PAGES: WorkbenchPages = {
  tab: (placed) => () =>
    Promise.all([import('./WorkbenchTabPage.tsx'), placed.module.load()]).then(([page, { Panel }]) => ({
      Component: page.workbenchTabPage(placed.module, Panel),
    })),
  redirect: (placed) => () =>
    import('./WorkbenchRedirect.tsx').then((page) => ({ Component: page.workbenchRedirect(placed) })),
  section: (placed) => () => placed.module.load().then(({ Panel }) => ({ Component: placedPanel(Panel, 'settings') })),
};

/** The route (and, as a tab, nav entry and prefetch) of one placed module, as a manifest of its own. */
function moduleManifest(placed: PlacedModule, pages: WorkbenchPages): FeatureManifest {
  const { module } = placed;
  const tab = placed.placement === 'tab';
  return {
    id: module.id,
    routes: [
      {
        id: module.id,
        titleKey: module.titleKey,
        load: tab ? pages.tab(placed) : pages.redirect(placed),
        ...(module.devOnly === true ? { devOnly: true } : {}),
      },
    ],
    ...(tab
      ? {
          nav: {
            icon: module.icon,
            titleKey: module.titleKey,
            navPriority: module.navPriority ?? WORKBENCH_TAB_PRIORITY,
          },
          ...(module.prefetch === undefined ? {} : { prefetch: module.prefetch }),
          ...(module.help === undefined ? {} : { help: module.help }),
        }
      : {}),
  };
}

/** `manifests` (enabled, in config order) with each owner's placed modules added after it. */
export function expandManifests(
  manifests: readonly FeatureManifest[],
  placed: readonly PlacedModule[],
  pages: WorkbenchPages = DEFAULT_WORKBENCH_PAGES,
): FeatureManifest[] {
  return manifests.flatMap((manifest) => {
    const own = placed.filter((entry) => entry.owner === manifest.id);
    // A host page opens on its first module: without a prefetch of its own, it warms that module's.
    const hosted =
      manifest.id === LAB_HOST
        ? inLabOrder(placed.filter((entry) => entry.placement === 'lab'))
        : own.filter((entry) => entry.placement === 'owner');
    const prefetch = manifest.prefetch ?? hosted[0]?.module.prefetch;
    const host = prefetch === undefined || prefetch === manifest.prefetch ? manifest : { ...manifest, prefetch };
    if (own.length === 0) return [host];
    const sections = own
      .filter((entry) => entry.placement === 'settings')
      .map((entry): FeatureSettingsSection => ({
        id: settingsSectionId(entry.module.id),
        titleKey: entry.module.titleKey,
        order: WORKBENCH_SETTINGS_ORDER,
        ...workbenchSettings(entry.module.id),
        load: pages.section(entry),
      }));
    const owner: FeatureManifest =
      sections.length === 0 ? host : { ...host, settingsSections: [...(host.settingsSections ?? []), ...sections] };
    return [owner, ...own.map((entry) => moduleManifest(entry, pages))];
  });
}
