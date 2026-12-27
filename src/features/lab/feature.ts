/**
 * The lab feature's manifest: the Lab — the AI workbench — at `/lab/<module>`, its tab pinned to the rail's bottom
 * (`end`), and its own workbench modules (./modules.ts: traces, experiments, evals, compare, platform). The Lab hosts
 * every module config/workbench.ts places in it, whichever feature contributes it. Enable, disable or reorder the
 * tab in config/features.ts; who may open it: `CAPABILITIES.workbench.access` (config/capabilities.ts).
 */
import { defineFeature } from '../../app/features/manifest.ts';
import { ACCOUNT_MODULES } from './account-modules.ts';
import { LAB_MODULES } from './modules.ts';
import { SPEND_MODULES } from './spend-module.ts';

export const feature = defineFeature({
  id: 'lab',
  // Its catalog and the Spending tab's (src/copy/en/spend.ts, and spend-parked.ts for Resume), which load with its code.
  copy: () =>
    Promise.all([
      import('../../copy/en/lab.ts'),
      import('../../copy/en/spend.ts'),
      import('../../copy/en/spend-parked.ts'),
    ]).then(([lab, spend, parked]) => ({ ...lab, ...spend, ...parked })),
  routes: [
    {
      id: 'lab',
      titleKey: 'shell.routes.lab',
      load: () => import('./route.tsx'),
      optionalParam: 'module',
      sidebarKey: 'lab.navLabel',
    },
  ],
  nav: { icon: 'routeLab', titleKey: 'shell.routes.lab', navPriority: 10, end: true },
  // No `prefetch`: the Lab opens on its first module, whose own prefetch the app uses (src/app/workbench).
  // Its own modules, then the AI accounts' (the app's keys and pools in the Lab, the person's own in Settings), then
  // Spending (its own tab by default).
  workbench: [...LAB_MODULES, ...ACCOUNT_MODULES, ...SPEND_MODULES],
});
