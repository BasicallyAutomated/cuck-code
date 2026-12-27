/**
 * `lab.compare` off: no Compare section (`/lab/compare` goes to the Lab's first section), and the model list is never
 * requested.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { renderLab } from './compare-harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { lab: { compare: false } }),
);

describe('Lab with compare off', () => {
  it('has no Compare section, sends its old addresses to the Lab, and never asks for the models', async () => {
    const { handle, router } = renderLab('/compare');
    const listModels = vi.spyOn(handle.client, 'listModels');
    const nav = await screen.findByRole('navigation', { name: t('lab.navLabel') });
    expect(within(nav).queryByRole('link', { name: t('lab.views.compare') })).toBeNull();
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/lab');
    });
    expect(screen.queryByText(t('lab.compare.description'))).toBeNull();
    expect(listModels).not.toHaveBeenCalled();
    const log = await handle.requestLog();
    expect(log.some((entry) => entry.endpoint === 'listModels')).toBe(false);
  });
});
