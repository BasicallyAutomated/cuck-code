/**
 * `plugins.devMode` off (the plugin runtime on), in a dev/e2e build where the loader would otherwise show: the
 * Plugins view lists the installed plugins as usual, with no dev-mode loader (no region, no file input).
 */
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { renderIntegrations } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    plugins: { runtime: true, devMode: false },
  }),
);

describe('plugins.devMode off', () => {
  it('lists the installed plugins with no dev-mode loader', async () => {
    const { container } = renderIntegrations('?view=plugins');
    const list = await screen.findByRole('list', { name: t('integrations.plugins.listLabel') });
    expect(within(list).getByRole('heading', { name: /Word count/u })).toBeVisible();
    expect(screen.queryByRole('region', { name: t('integrations.plugins.dev.title') })).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(within(list).queryByText(t('integrations.plugins.dev.badge'))).toBeNull();
  });
});
