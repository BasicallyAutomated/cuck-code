/**
 * `CAPABILITIES.integrations.directory` and `CAPABILITIES.plugins.runtime` off: no view tab (the page says
 * integrations are off), no palette command, no prefetch request, and none of the integrations endpoints is called.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EndpointId } from '../../../../src/api/contract/index.ts';
import { integrationsApi } from '../../../../src/api/contract/integrations.ts';
import { t } from '../../../../src/copy/index.ts';
import { feature } from '../../../../src/features/integrations/feature.ts';
import { INTEGRATIONS_VIEW_IDS } from '../../../../src/features/integrations/params.ts';
import { INTEGRATIONS_VIEWS } from '../../../../src/features/integrations/views.tsx';
import { renderIntegrations } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    integrations: { directory: false },
    plugins: { runtime: false },
  }),
);

const ENDPOINTS = new Set(Object.keys(integrationsApi.endpoints) as EndpointId[]);

describe('integrations with every switch off', () => {
  it('ships no view or command', () => {
    expect(INTEGRATIONS_VIEW_IDS).toEqual([]);
    expect(INTEGRATIONS_VIEWS).toEqual({});
    expect(feature.commands ?? []).toEqual([]);
  });

  it('shows that integrations are off and requests nothing', async () => {
    const { handle } = renderIntegrations('?view=plugins');
    expect(await screen.findByText(t('integrations.none.title'))).toBeVisible();
    expect(screen.queryByRole('tablist')).toBeNull();
    const log = await handle.requestLog();
    expect(log.filter((entry) => ENDPOINTS.has(entry.endpoint as EndpointId))).toEqual([]);
  });

  it('prefetches nothing', async () => {
    const query = vi.fn();
    await feature.prefetch?.({ queryClient: { query } as never, api: {} as never, layout: 'expanded' });
    expect(query).not.toHaveBeenCalled();
  });
});
