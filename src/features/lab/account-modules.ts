/**
 * The workbench modules for AI accounts: the app's own (placed in the Lab, config/workbench.ts) and the person's own
 * (a settings section). The Lab's manifest contributes them (./feature.ts; the admin feature did until L.11 removed
 * it), and all three are `@feature lab` in config/workbench.ts, so they live here and go with the Lab. The panels
 * stay in src/app/ai-accounts. Light on purpose: no React, no copy.
 */
import { WORKBENCH } from '../../../config/workbench.ts';
import type { WorkbenchModule } from '../../app/workbench/module.ts';

export const ACCOUNT_MODULES: readonly WorkbenchModule[] = [
  ...(WORKBENCH.accounts !== 'off'
    ? [
        {
          id: 'accounts',
          titleKey: 'aiAccounts.views.accounts',
          descriptionKey: 'aiAccounts.viewDescriptions.accounts',
          icon: 'apiKey',
          group: 'govern',
          load: () =>
            import('../../app/ai-accounts/OrgAccountsView.tsx').then((module) => ({
              Panel: module.OrgAccountsView,
            })),
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(WORKBENCH.myAccounts !== 'off'
    ? [
        {
          id: 'myAccounts',
          titleKey: 'aiAccounts.views.myAccounts',
          descriptionKey: 'aiAccounts.viewDescriptions.myAccounts',
          icon: 'apiKey',
          group: 'govern',
          load: () =>
            import('../../app/ai-accounts/MySection.tsx').then((module) => ({ Panel: module.MyAccountsPanel })),
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(WORKBENCH.myClaudeAccounts !== 'off'
    ? [
        {
          id: 'myClaudeAccounts',
          titleKey: 'aiAccounts.views.myClaudeAccounts',
          descriptionKey: 'aiAccounts.viewDescriptions.myClaudeAccounts',
          icon: 'apiKey',
          group: 'govern',
          load: () =>
            import('../../app/ai-accounts/claude/ClaudeAccountsPanel.tsx').then((module) => ({
              Panel: module.ClaudeAccountsPanel,
            })),
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(WORKBENCH.myHarnesses !== 'off'
    ? [
        {
          id: 'myHarnesses',
          titleKey: 'aiAccounts.views.myHarnesses',
          descriptionKey: 'aiAccounts.viewDescriptions.myHarnesses',
          icon: 'routeCode',
          group: 'govern',
          load: () =>
            import('../../app/ai-accounts/harness/HarnessesPanel.tsx').then((module) => ({
              Panel: module.HarnessesPanel,
            })),
        } as const satisfies WorkbenchModule,
      ]
    : []),
];
