/**
 * Every `CAPABILITIES.agents` switch off: no module (the page says agent tools are off), no settings section, no
 * palette command, no prefetch request, and none of the agents endpoints is ever called.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ENDPOINTS, type EndpointId } from '../../../../src/api/contract/index.ts';
import { agentsApi } from '../../../../src/api/contract/agents.ts';
import { t } from '../../../../src/copy/index.ts';
import { feature } from '../../../../src/features/agents/feature.ts';
import { AGENT_MODULES } from '../../../../src/features/agents/modules.ts';
import { renderAgents } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    agents: {
      runs: false,
      assistants: false,
      spaces: false,
      knowledge: false,
      prompts: false,
      memory: false,
      connectors: false,
      tools: false,
      personalization: false,
      import: false,
    },
  }),
);

const AGENT_ENDPOINTS = new Set(Object.keys(agentsApi.endpoints) as EndpointId[]);

describe('agents with every switch off', () => {
  it('ships no view, settings section or command', () => {
    expect(AGENT_MODULES).toEqual([]);
    expect(feature.settingsSections ?? []).toEqual([]);
    expect(feature.commands ?? []).toEqual([]);
    expect(Object.keys(ENDPOINTS)).toEqual(expect.arrayContaining([...AGENT_ENDPOINTS]));
  });

  it('shows that agent tools are off and requests nothing', async () => {
    const { handle } = renderAgents('?view=runs');
    expect(await screen.findByText(t('agents.none.title'))).toBeVisible();
    expect(screen.queryByRole('tablist')).toBeNull();
    const log = await handle.requestLog();
    expect(log.filter((entry) => AGENT_ENDPOINTS.has(entry.endpoint as EndpointId))).toEqual([]);
  });

  it('prefetches nothing', async () => {
    const query = vi.fn();
    await feature.prefetch?.({ queryClient: { query } as never, api: {} as never, layout: 'expanded' });
    expect(query).not.toHaveBeenCalled();
  });
});
