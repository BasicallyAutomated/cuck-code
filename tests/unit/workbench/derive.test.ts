/**
 * Placed modules in the derived app (src/app/features/derive.ts + src/app/workbench/synthesize.ts), on SYNTHETIC
 * manifests (./fixtures.ts: a feature `alpha` with modules, the Lab with its own, the admin console): a module placed
 * `'tab'` is a route, a nav entry after its owner and a prefetch target; `'settings'` a section of its owner's; every
 * placed module keeps a route at its own segment (a redirect when it lives elsewhere); `'off'` leaves nothing; the
 * palette's commands open each module wherever it lives; a host without a prefetch of its own warms its first
 * module's; without the Lab, its modules fall back to their owners' pages.
 */
import { describe, expect, it } from 'vitest';
import { deriveFeatures } from '../../../src/app/features/derive.ts';
import type { LazyComponentModule } from '../../../src/app/features/manifest.ts';
import { paths, type RouteId } from '../../../src/app/route-paths.ts';
import type { WorkbenchModule } from '../../../src/app/workbench/module.ts';
import { WORKBENCH_SETTINGS_ORDER, type WorkbenchPages } from '../../../src/app/workbench/synthesize.ts';
import {
  ADMIN,
  ALPHA,
  FIXTURE_REGISTRY,
  fixturePlacements,
  LAB,
  moduleId,
  routeId,
  type FixtureModuleName,
} from './fixtures.ts';

const page =
  (kind: string): LazyComponentModule =>
  () =>
    Promise.resolve({ Component: () => kind });
const PAGES: WorkbenchPages = {
  tab: () => page('tab'),
  redirect: () => page('redirect'),
  section: () => page('section'),
};

const prefetch = () => Promise.resolve();
const CHAT = routeId('chat');

/** The fixtures, with notes warming a query (so a tab or a host has something to prefetch). */
const REGISTRY = {
  ...FIXTURE_REGISTRY,
  [ALPHA]: {
    ...FIXTURE_REGISTRY[ALPHA],
    workbench: (FIXTURE_REGISTRY[ALPHA].workbench ?? []).map((module): WorkbenchModule =>
      module.id === moduleId('notes') ? { ...module, prefetch } : module,
    ),
  },
};

function derive(
  overrides: Partial<Record<FixtureModuleName, Parameters<typeof fixturePlacements>[0]>>,
  enabled: readonly RouteId[] = [CHAT, ALPHA, LAB, ADMIN],
) {
  return deriveFeatures(REGISTRY, enabled, {
    devSurfaces: true,
    preferredDefault: CHAT,
    pathOf: (id) => `/${id}`,
    segmentOf: (id) => id,
    placements: fixturePlacements('lab', { drafts: 'owner', ...overrides }),
    workbenchPages: PAGES,
  });
}

const commandTo = (derived: ReturnType<typeof derive>, id: string): string | undefined => {
  const action = derived.commands.find((command) => command.id === id)?.action;
  return action?.kind === 'navigate' ? action.to : undefined;
};

const NOTES = moduleId('notes');

describe('workbench modules in the derived app', () => {
  it('a module placed as a tab is a route, a nav entry after its owner and a prefetch target', () => {
    const derived = derive({ notes: 'tab' });
    expect(derived.routes.map((route) => route.id)).toContain(NOTES);
    const nav = derived.nav.map((entry) => entry.id);
    expect(nav.indexOf(NOTES)).toBe(nav.indexOf(ALPHA) + 1);
    expect(derived.nav.find((entry) => entry.id === NOTES)).toMatchObject({ to: '/notes', icon: 'test' });
    expect(derived.prefetchTargets.find((target) => target.routeId === NOTES)?.prefetch).toBe(prefetch);
    // A tab has its own nav "Go to"; no extra workbench one.
    expect(derived.commands.filter((command) => command.id === `${NOTES}.goTo`)).toHaveLength(1);
    expect(commandTo(derived, `${NOTES}.goTo`)).toBe('/notes');
  });

  it('a module placed in Settings is a section of its owner’s', () => {
    const derived = derive({ notes: 'settings' });
    const section = derived.settingsSections.find((entry) => entry.id === 'workbench-notes');
    expect(section).toMatchObject({ featureId: ALPHA, order: WORKBENCH_SETTINGS_ORDER });
    expect(derived.nav.map((entry) => entry.id)).not.toContain(NOTES);
    expect(commandTo(derived, `${NOTES}.goTo`)).toBe(`${paths.home()}?settings=workbench-notes`);
  });

  it('keeps every placed module’s own segment as a redirect, and leaves nothing of an `off` one', () => {
    const derived = derive({ meter: 'off' });
    const routes = derived.routes.map((route) => route.id);
    expect(routes).toContain(NOTES);
    expect(routes).not.toContain(moduleId('meter'));
    expect(derived.nav.map((entry) => entry.id)).not.toContain(NOTES);
    expect(derived.commands.map((command) => command.id)).not.toContain('meter.goTo');
    expect(derived.workbench.map((placed) => placed.module.id)).not.toContain(moduleId('meter'));
  });

  it('opens each module from the palette wherever it lives, with its params', () => {
    const derived = derive({});
    expect(commandTo(derived, 'alpha.newDraft')).toBe('/alpha?view=drafts&new');
    expect(commandTo(derived, 'meter.goTo')).toBe('/lab/meter');
    expect(commandTo(derived, `${NOTES}.goTo`)).toBe('/lab/notes');
    const moved = derive({ drafts: 'lab' });
    expect(commandTo(moved, 'alpha.newDraft')).toBe('/lab/drafts?new');
  });

  it('warms a host’s first module when the host has no prefetch of its own', () => {
    // The Lab opens on notes (Knowledge comes before Observe).
    expect(derive({}).prefetchTargets.find((target) => target.routeId === LAB)?.prefetch).toBe(prefetch);
    // alpha's page opens on notes when notes is its first view.
    const owner = derive({ notes: 'owner', drafts: 'lab' });
    expect(owner.prefetchTargets.find((target) => target.routeId === ALPHA)?.prefetch).toBe(prefetch);
  });

  it('without the Lab, its modules show on their owners’ pages', () => {
    const derived = derive({}, [CHAT, ALPHA]);
    const notes = derived.workbench.find((placed) => placed.module.id === NOTES);
    expect(notes?.placement).toBe('owner');
    expect(commandTo(derived, `${NOTES}.goTo`)).toBe('/alpha?view=notes');
    expect(derived.workbench.some((placed) => placed.owner === LAB)).toBe(false);
  });
});
