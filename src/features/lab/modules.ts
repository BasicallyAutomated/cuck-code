/**
 * The lab feature's own workbench modules (src/app/workbench): traces, experiments, evals, compare and (dev builds)
 * platform — what the Lab's old tabs were, each now a module like any other feature's. Where each shows is
 * config/workbench.ts (the Lab by default); the Lab page only hosts (./LabPage.tsx). Each entry reads its switches
 * (`CAPABILITIES.lab.*`, its placement), so a switched-off module leaves no route, command, request or chunk.
 *
 * The old views' names (`/lab?view=investigate`) are each module's `legacyViews`: old links still land.
 *
 * Light on purpose (no React, no copy): the manifest is part of the entry chunk.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import type { FeaturePrefetch } from '../../app/features/manifest.ts';
import type { WorkbenchModule } from '../../app/workbench/module.ts';
import { labModelsQuery, labQuery } from './queries.ts';

/** Traces, Experiments and Evals read the one Lab snapshot (GET /v1/lab). */
const prefetchSnapshot: FeaturePrefetch = ({ queryClient, api }) => queryClient.query(labQuery(api));

/** Compare reads the model list (GET /v1/models): what a host opens on when Compare is its first module. */
const prefetchModels: FeaturePrefetch = ({ queryClient, api }) => queryClient.query(labModelsQuery(api));

export const LAB_MODULES: readonly WorkbenchModule[] = [
  ...(WORKBENCH.traces !== 'off'
    ? [
        {
          id: 'traces',
          titleKey: 'lab.views.traces',
          descriptionKey: 'lab.viewDescriptions.traces',
          icon: 'routeAnalytics',
          group: 'observe',
          load: () => import('./InvestigateView.tsx').then((module) => ({ Panel: module.TracesPanel })),
          prefetch: prefetchSnapshot,
          legacyViews: ['investigate'],
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(WORKBENCH.experiments !== 'off'
    ? [
        {
          id: 'experiments',
          titleKey: 'lab.views.experiments',
          descriptionKey: 'lab.viewDescriptions.experiments',
          icon: 'trendUp',
          group: 'evaluate',
          load: () => import('./ManageView.tsx').then((module) => ({ Panel: module.ExperimentsPanel })),
          prefetch: prefetchSnapshot,
          legacyViews: ['manage'],
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(WORKBENCH.evals !== 'off'
    ? [
        {
          id: 'evals',
          titleKey: 'lab.views.evals',
          descriptionKey: 'lab.viewDescriptions.evals',
          icon: 'test',
          group: 'evaluate',
          load: () => import('./TestView.tsx').then((module) => ({ Panel: module.EvalsPanel })),
          prefetch: prefetchSnapshot,
          legacyViews: ['test'],
        } as const satisfies WorkbenchModule,
      ]
    : []),
  // Capability `lab.compare`: its form kit and streaming columns are their own chunk.
  ...(CAPABILITIES.lab.compare && WORKBENCH.compare !== 'off'
    ? [
        {
          id: 'compare',
          titleKey: 'lab.views.compare',
          descriptionKey: 'lab.viewDescriptions.compare',
          icon: 'compare',
          group: 'build',
          load: () => import('./CompareView.tsx').then((module) => ({ Panel: module.CompareView })),
          prefetch: prefetchModels,
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(WORKBENCH.models !== 'off'
    ? [
        {
          id: 'models',
          titleKey: 'aiAccounts.views.models',
          descriptionKey: 'aiAccounts.viewDescriptions.models',
          icon: 'routeLab',
          group: 'models',
          load: () => import('./models/ModelsView.tsx').then((module) => ({ Panel: module.ModelsView })),
        } as const satisfies WorkbenchModule,
      ]
    : []),
  // Dev and e2e builds only: the developer panel for flags, analytics and tours (src/app). The `typeof` guard lets
  // Node tooling that imports the manifests (the docs map) run without Vite's define; builds still fold it away.
  ...(typeof __DEV_SURFACES__ !== 'undefined' && __DEV_SURFACES__ && WORKBENCH.platform !== 'off'
    ? [
        {
          id: 'platform',
          titleKey: 'lab.views.platform',
          descriptionKey: 'lab.viewDescriptions.platform',
          icon: 'server',
          group: 'developer',
          devOnly: true,
          load: () => import('./PlatformView.tsx').then((module) => ({ Panel: module.PlatformView })),
        } as const satisfies WorkbenchModule,
      ]
    : []),
];
