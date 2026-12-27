/**
 * SYNTHETIC workbench modules and features for the generic workbench tests: ids that are no real module or feature
 * (config/workbench.ts and config/features.ts name the real ones), so removing any feature — the Lab, the admin
 * console, a module's owner — never breaks these files. The hosts keep their real ids (`'lab'`, `'admin'`: plain
 * strings in src/app/workbench, so they exist whether or not those features ship).
 *
 * Two owners: `alpha`, an ordinary feature page with modules of its own (like the agents feature), and the Lab.
 */
import type { WorkbenchPlacement } from '../../../config/workbench.ts';
import { defineFeature, type FeatureManifest } from '../../../src/app/features/manifest.ts';
import type { RouteId } from '../../../src/app/route-paths.ts';
import type { WorkbenchModule, WorkbenchModuleId } from '../../../src/app/workbench/module.ts';
import {
  ADMIN_HOST,
  LAB_HOST,
  type WorkbenchContribution,
  type WorkbenchPlacements,
} from '../../../src/app/workbench/placement.ts';

export type FixtureModuleName = 'notes' | 'drafts' | 'meter' | 'debug';

/** A synthetic module id (cast: the real ids are config/workbench.ts's keys). */
export const moduleId = (name: FixtureModuleName): WorkbenchModuleId => name as string as WorkbenchModuleId;
/** A synthetic or host feature id (cast: the real ids are ROUTE_SEGMENTS's keys). */
export const routeId = (name: string): RouteId => name as RouteId;

export const ALPHA = routeId('alpha');
export const LAB = routeId(LAB_HOST);
export const ADMIN = routeId(ADMIN_HOST);

const Panel = () => null;

export const fixtureModule = (name: FixtureModuleName, extra: Partial<WorkbenchModule> = {}): WorkbenchModule => ({
  id: moduleId(name),
  titleKey: 'workbench.groups.build',
  descriptionKey: 'workbench.elsewhere.description',
  icon: 'test',
  group: 'build',
  load: () => Promise.resolve({ Panel }),
  ...extra,
});

/** alpha's modules: notes (Knowledge; an open note in `?noteId=`) and drafts (Build; `?new` opens a new one). */
export const ALPHA_MODULES: WorkbenchContribution = {
  owner: ALPHA,
  modules: [
    fixtureModule('notes', { group: 'knowledge', params: ['noteId'] }),
    fixtureModule('drafts', {
      params: ['new'],
      commands: [
        {
          id: 'alpha.newDraft',
          titleKey: 'workbench.groups.build',
          icon: 'plus',
          params: { new: '' },
        },
      ],
    }),
  ],
};

/** The Lab's own: meter (Observe; once the Lab's `?view=gauge`) and debug (Developer; dev builds only). */
export const LAB_MODULES: WorkbenchContribution = {
  owner: LAB,
  modules: [
    fixtureModule('meter', { group: 'observe', legacyViews: ['gauge'] }),
    fixtureModule('debug', { group: 'developer', devOnly: true }),
  ],
};

/** The fixtures' "config/workbench.ts": every module at `wanted` but the `overrides`, in this order. */
export function fixturePlacements(
  wanted: WorkbenchPlacement,
  overrides: Partial<Record<FixtureModuleName, WorkbenchPlacement>> = {},
): WorkbenchPlacements {
  const names: readonly FixtureModuleName[] = ['drafts', 'notes', 'meter', 'debug'];
  return Object.fromEntries(names.map((name) => [moduleId(name), overrides[name] ?? wanted]));
}

const load = () => Promise.resolve({ Component: () => null });

/** Synthetic manifests: alpha (a tab with modules), the Lab and the admin console (hosts), chat (the default). */
export const FIXTURE_REGISTRY = {
  chat: defineFeature({
    id: routeId('chat'),
    routes: [{ id: routeId('chat'), titleKey: 'shell.routes.chat', load }],
    nav: { icon: 'newChat', titleKey: 'shell.routes.chat', navPriority: 50 },
  }),
  alpha: defineFeature({
    id: ALPHA,
    routes: [{ id: ALPHA, titleKey: 'shell.routes.gallery', load }],
    nav: { icon: 'collection', titleKey: 'shell.routes.gallery', navPriority: 40 },
    workbench: ALPHA_MODULES.modules,
  }),
  lab: defineFeature({
    id: LAB,
    routes: [{ id: LAB, titleKey: 'shell.routes.settings', load, optionalParam: 'module' }],
    nav: { icon: 'test', titleKey: 'shell.routes.settings', navPriority: 10, end: true },
    workbench: LAB_MODULES.modules,
  }),
  admin: defineFeature({
    id: ADMIN,
    routes: [{ id: ADMIN, titleKey: 'shell.notFound.title', load }],
  }),
} as Readonly<Record<string, FeatureManifest>> as Readonly<Record<RouteId, FeatureManifest>>;
