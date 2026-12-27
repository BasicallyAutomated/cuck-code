/**
 * The feature system: manifests + the enabled list (config/features.ts) → routes, nav, settings sections, commands,
 * the default route and the compact bottom-tab split. The derivations are pure, so these tests feed them other
 * lists and SYNTHETIC manifests (ids that are no real feature, so removing any feature never breaks this file) to
 * prove that switching a feature off leaves nothing of it behind.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_FEATURE, FEATURES } from '../../../config/features.ts';
import { commandTitle, deriveFeatures, splitCompactNav, type NavEntry } from '../../../src/app/features/derive.ts';
import { defineFeature, type FeatureManifest } from '../../../src/app/features/manifest.ts';
import { APP_FEATURES, appFeatures, FEATURE_REGISTRY, type FeatureId } from '../../../src/app/features/registry.ts';
import { DEFAULT_ROUTE_ID, paths, pickDefaultRoute, type RouteId } from '../../../src/app/route-paths.ts';
import { t } from '../../../src/copy/index.ts';

const Component = () => null;
const load = () => Promise.resolve({ Component });

type SyntheticName = 'alpha' | 'beta' | 'gamma' | 'delta' | 'extra';
/** A synthetic feature id (no ROUTE_SEGMENTS entry: paths come from `pathOf`). */
const id = (name: SyntheticName): RouteId => name as string as RouteId;
const pathOf = (route: RouteId): string => `/${route}`;

/** Synthetic manifests with every contribution kind, so "disabled" has something to remove. */
const SYNTHETIC: Readonly<Record<SyntheticName, FeatureManifest>> = {
  // A tab with a settings section, a command and a notification kind (like chat).
  alpha: defineFeature({
    id: id('alpha'),
    routes: [{ id: id('alpha'), titleKey: 'shell.routes.chat', load }],
    nav: { icon: 'newChat', titleKey: 'shell.routes.chat', navPriority: 50 },
    settingsSections: [{ id: 'alpha-drafts', titleKey: 'settings.general.title', order: 20, load }],
    commands: [
      {
        id: 'alpha.new',
        titleKey: 'shell.navMore.title',
        icon: 'plus',
        action: { kind: 'navigate', to: pathOf(id('alpha')) },
      },
    ],
    notificationKinds: [{ id: 'alpha.reply', titleKey: 'shell.routes.chat', icon: 'newChat' }],
  }),
  // A tab pinned to the rail's end, with a settings section and a command (like the Lab).
  beta: defineFeature({
    id: id('beta'),
    routes: [{ id: id('beta'), titleKey: 'shell.routes.gallery', load }],
    nav: { icon: 'collection', titleKey: 'shell.routes.gallery', navPriority: 10, end: true },
    settingsSections: [{ id: 'beta-experiments', titleKey: 'settings.notifications.title', order: 10, load }],
    commands: [
      {
        id: 'beta.test',
        titleKey: 'shell.notFound.title',
        icon: 'collection',
        action: { kind: 'navigate', to: pathOf(id('beta')) },
      },
    ],
  }),
  // A plain tab.
  gamma: defineFeature({
    id: id('gamma'),
    routes: [{ id: id('gamma'), titleKey: 'shell.routes.settings', load }],
    nav: { icon: 'document', titleKey: 'shell.routes.settings', navPriority: 30 },
  }),
  // A feature without a tab, with a dev-only extra route.
  delta: defineFeature({
    id: id('delta'),
    routes: [
      { id: id('delta'), titleKey: 'shell.notFound.title', load },
      { id: id('extra'), titleKey: 'shell.routes.gallery', load, devOnly: true },
    ],
  }),
  extra: defineFeature({ id: id('extra'), routes: [{ id: id('extra'), titleKey: 'shell.routes.gallery', load }] }),
};

const registry = SYNTHETIC as Readonly<Record<string, FeatureManifest>> as Readonly<Record<RouteId, FeatureManifest>>;

const derive = (enabled: readonly SyntheticName[], devSurfaces = false) =>
  deriveFeatures(registry, enabled.map(id), { devSurfaces, preferredDefault: id('alpha'), pathOf });

describe('the app config', () => {
  it('every registered manifest is keyed by its own id, and its main route is the feature id', () => {
    for (const [key, manifest] of Object.entries(FEATURE_REGISTRY)) {
      expect(manifest.id).toBe(key);
      expect(manifest.routes[0].id).toBe(key);
    }
  });

  it('nav follows config/features.ts order (features without `nav` have no tab)', () => {
    const tabbed = FEATURES.filter((feature) => FEATURE_REGISTRY[feature].nav !== undefined);
    expect(APP_FEATURES.ids).toEqual(FEATURES);
    // Workbench modules placed 'tab' (config/workbench.ts) add tabs of their own; the features' keep their order.
    const features = APP_FEATURES.nav.filter((entry) => (FEATURES as readonly string[]).includes(entry.id));
    expect(features.map((entry) => entry.id)).toEqual(tabbed);
    expect(features.map((entry) => entry.to)).toEqual(tabbed.map((feature) => paths.route(feature)));
    const moduleTabs = APP_FEATURES.workbench.filter((placed) => placed.placement === 'tab');
    expect(APP_FEATURES.nav.length).toBe(tabbed.length + moduleTabs.length);
  });

  it('the default route (`/`, not-found, paths.home) agrees with the derived one', () => {
    expect(APP_FEATURES.defaultRoute.id).toBe(DEFAULT_ROUTE_ID);
    expect(paths.home()).toBe(paths.route(APP_FEATURES.defaultRoute.id));
    const tabbed: readonly RouteId[] = FEATURES.filter((feature) => FEATURE_REGISTRY[feature].nav !== undefined);
    expect(DEFAULT_ROUTE_ID).toBe(pickDefaultRoute(tabbed.length > 0 ? tabbed : FEATURES, DEFAULT_FEATURE));
  });

  it('every nav feature gets a "Go to" command to its main route', () => {
    for (const entry of APP_FEATURES.nav) {
      const command = APP_FEATURES.commands.find((candidate) => candidate.id === `${entry.id}.goTo`);
      expect(command?.action, entry.id).toEqual({ kind: 'navigate', to: entry.to });
      expect(command && commandTitle(command.title)).toBe(t('shell.commands.goTo', { page: t(entry.titleKey) }));
    }
  });

  it.each([...FEATURES])('disabling %s removes its route, tab and command', (disabled) => {
    // By position, not by comparing ids: once every feature but chat is removed, the id type is the literal 'chat'
    // and lint would call a comparison constant.
    const enabled: readonly FeatureId[] = FEATURES;
    const rest = enabled.toSpliced(enabled.indexOf(disabled), 1);
    if (rest.length === 0) return;
    const without = appFeatures(rest, false);
    expect(without.routes.map((route) => route.id)).not.toContain(disabled);
    expect(without.nav.map((entry) => entry.id)).not.toContain(disabled);
    expect(without.commands.map((command) => command.featureId)).not.toContain(disabled);
  });
});

describe('deriveFeatures', () => {
  it('derives every contribution of the enabled features, in config order', () => {
    const all = derive(['beta', 'alpha', 'gamma', 'delta']);
    expect(all.routes.map((route) => route.id)).toEqual(['beta', 'alpha', 'gamma', 'delta']);
    expect(all.nav.map((entry) => entry.id)).toEqual(['beta', 'alpha', 'gamma']);
    expect(all.nav[0]).toEqual({
      id: 'beta',
      to: '/beta',
      icon: 'collection',
      titleKey: 'shell.routes.gallery',
      navPriority: 10,
      end: true,
      secondary: false,
    });
    // Sorted by `order`, whatever the config order.
    expect(all.settingsSections.map((section) => section.id)).toEqual(['beta-experiments', 'alpha-drafts']);
    expect(all.commands.map((command) => command.id)).toEqual([
      'beta.goTo',
      'alpha.goTo',
      'gamma.goTo',
      'beta.test',
      'alpha.new',
    ]);
    expect(all.notificationKinds.map((kind) => kind.id)).toEqual(['alpha.reply']);
  });

  it('nav paths come from `pathOf` (the app: paths.route)', () => {
    const custom = deriveFeatures(registry, [id('gamma')], {
      devSurfaces: false,
      preferredDefault: id('gamma'),
      pathOf: (route) => `/custom/${route}`,
    });
    expect(custom.nav.map((entry) => entry.to)).toEqual(['/custom/gamma']);
    expect(custom.commands[0]?.action).toEqual({ kind: 'navigate', to: '/custom/gamma' });
  });

  it('a disabled feature contributes nothing: no route, tab, settings section, command or notification kind', () => {
    const withoutBeta = derive(['alpha', 'gamma', 'delta']);
    const owners = [
      ...withoutBeta.routes.map((route) => route.id),
      ...withoutBeta.nav.map((entry) => entry.id),
      ...withoutBeta.settingsSections.map((section) => section.featureId),
      ...withoutBeta.commands.map((command) => command.featureId),
    ];
    expect(owners).not.toContain('beta');
    expect(withoutBeta.settingsSections.map((section) => section.id)).toEqual(['alpha-drafts']);

    const withoutAlpha = derive(['beta', 'gamma']);
    expect(withoutAlpha.commands.map((command) => command.id)).toEqual(['beta.goTo', 'gamma.goTo', 'beta.test']);
    expect(withoutAlpha.notificationKinds).toEqual([]);
  });

  it('routes dev-only feature routes only with dev surfaces', () => {
    expect(derive(['delta']).routes.map((route) => route.id)).toEqual(['delta']);
    expect(derive(['delta'], true).routes.map((route) => route.id)).toEqual(['delta', 'extra']);
  });

  it('the default route is the preferred feature, else the first enabled NAV feature', () => {
    expect(derive(['beta', 'alpha']).defaultRoute.id).toBe('alpha');
    // alpha disabled: delta (no tab) is skipped, gamma is the first nav feature.
    expect(derive(['delta', 'gamma', 'beta']).defaultRoute.id).toBe('gamma');
    // No nav feature at all: the first routed one.
    expect(derive(['delta']).defaultRoute.id).toBe('delta');
  });

  it('rejects duplicate ids, a duplicate route and an empty list', () => {
    expect(() => derive(['alpha', 'alpha'])).toThrow(/duplicate/);
    expect(() => derive(['delta', 'extra'], true)).toThrow(/duplicate route/);
    expect(() => derive([])).toThrow();
  });
});

describe('pickDefaultRoute', () => {
  it('keeps the preferred id when enabled, else takes the first', () => {
    expect(pickDefaultRoute([id('alpha'), id('beta')], id('beta'))).toBe('beta');
    expect(pickDefaultRoute([id('gamma'), id('beta')], id('alpha'))).toBe('gamma');
    expect(() => pickDefaultRoute([], id('alpha'))).toThrow();
  });
});

describe('splitCompactNav', () => {
  /** Eight destinations, priorities deliberately not in nav order. */
  const EIGHT: readonly NavEntry[] = [10, 80, 30, 70, 20, 60, 40, 50].map((navPriority, index) => ({
    id: `f${String(index + 1)}`,
    to: `/f${String(index + 1)}`,
    icon: 'collection',
    titleKey: 'shell.routes.gallery',
    navPriority,
    end: false,
    secondary: false,
  }));

  it('shows every entry when they fit', () => {
    expect(splitCompactNav(EIGHT.slice(0, 5), 5)).toEqual({ tabs: EIGHT.slice(0, 5), more: [] });
    expect(splitCompactNav(EIGHT, 8).more).toEqual([]);
  });

  it('with more entries than tabs: max - 1 highest-priority tabs (nav order kept), the rest under More', () => {
    const { tabs, more } = splitCompactNav(EIGHT, 5);
    expect(tabs.map((entry) => entry.id)).toEqual(['f2', 'f4', 'f6', 'f8']);
    expect(more.map((entry) => entry.id)).toEqual(['f1', 'f3', 'f5', 'f7']);
  });

  it('breaks priority ties by nav order', () => {
    const tied = EIGHT.map((entry) => ({ ...entry, navPriority: 1 }));
    expect(splitCompactNav(tied, 4).tabs.map((entry) => entry.id)).toEqual(['f1', 'f2', 'f3']);
  });
});
