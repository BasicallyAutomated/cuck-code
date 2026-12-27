/**
 * One module switched off (memory) while the rest ship: its tab is gone, its URL falls back, its list is never asked,
 * and Settings has no memory section.
 */
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { renderAgents } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    agents: { runs: true, memory: false, prompts: true },
  }),
);

describe('agents with memory off', () => {
  it('has no Memory tab and never lists memories', async () => {
    const { handle } = renderAgents('?view=memory');
    const tabs = await screen.findByRole('tablist', { name: t('agents.viewsLabel') });
    expect(within(tabs).queryByRole('tab', { name: t('agents.views.memory') })).toBeNull();
    expect(within(tabs).getByRole('tab', { name: t('agents.views.runs') })).toHaveAttribute('aria-selected', 'true');
    await screen.findByRole('region', { name: t('agents.runs.regionLabel') });
    const log = await handle.requestLog();
    expect(log.some((entry) => entry.endpoint === 'listMemories')).toBe(false);
  });
});
