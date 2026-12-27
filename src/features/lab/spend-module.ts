/**
 * The Spending module (`spend`): where the AI's money and tokens go, by project, system, model and account, with
 * the limits on them. The Lab's manifest contributes it (./feature.ts), `@feature lab` in config/workbench.ts,
 * which places it in its own tab by default. The panel lives in src/app/spend, because a session's paused banner
 * (the Code tab) and other pages' "Open Spending" links use it too. Light on purpose: no React, no copy.
 */
import { WORKBENCH } from '../../../config/workbench.ts';
import type { WorkbenchModule } from '../../app/workbench/module.ts';
import { SPEND_PARAMS } from '../../app/spend/param-names.ts';

export const SPEND_MODULES: readonly WorkbenchModule[] = [
  ...(WORKBENCH.spend !== 'off'
    ? [
        {
          id: 'spend',
          titleKey: 'spend.views.spend',
          descriptionKey: 'spend.viewDescriptions.spend',
          icon: 'routeSpend',
          group: 'observe',
          load: () => import('../../app/spend/SpendPanel.tsx').then((module) => ({ Panel: module.SpendPanel })),
          params: SPEND_PARAMS,
        } as const satisfies WorkbenchModule,
      ]
    : []),
];
