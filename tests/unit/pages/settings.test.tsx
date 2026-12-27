/** The settings dialog's server-backed sections in the four states of GET /v1/settings. */
import { vi } from 'vitest';
import { t } from '../../../src/copy/index.ts';
import { SettingsDialog } from '../../../src/features/settings/SettingsDialog.tsx';
import { describePageStates } from './page-states.tsx';

// Pins the switches these tests exercise, so they hold whatever config/capabilities.ts ships
// (`pnpm check:capabilities` runs them with each switch flipped).
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    // The billing sections are tested on their own (tests/unit/billing): they need the router this test lacks.
    billing: { enabled: false },
  }),
);

describePageStates({
  name: 'settings',
  Page: () => <SettingsDialog open onOpenChange={() => undefined} />,
  heading: 'dialog',
  title: t('shell.routes.settings'),
  region: t('settings.account.label'),
  // "Empty" settings are the server defaults: rendered like populated ones.
  emptyTitle: null,
  errorTitle: t('settings.account.errorTitle'),
  content: 'switch',
});
