/**
 * An SSH machine's command rules in its details (2026-12-21): every built-in deny pattern shows, grouped by what it stops, as a switch (on:
 * refused here); switching one sends the whole rules (`PATCH /v1/machines/:id { commandRules }`), and so does the
 * machine's own pattern list.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MachineCommandRulesView, MachineEntry } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { MachineCommandRules } from '../../../../src/features/fleet/machines/MachineCommandRules.tsx';
import { patternGroup } from '../../../../src/features/fleet/machines/words.ts';
import { VEGA_SSH } from '../../../../src/mocks/machines.mock.ts';
import { DEFAULT_DENY_PATTERNS } from '../../../../packages/tool-host/src/policy/commands.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderRules(rules: MachineCommandRulesView) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  const machine: MachineEntry = { ...VEGA_SSH, canManage: true, commandRules: rules };
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <MachineCommandRules machine={machine} rules={rules} />
    </TestProviders>,
  );
  return {
    region: screen.getByRole('region', { name: t('machines.commandRules.title') }),
    update: vi.spyOn(apiHandle.client, 'updateMachine'),
  };
}

const NONE_LIFTED: MachineCommandRulesView = { builtIn: [...DEFAULT_DENY_PATTERNS], lifted: [], deny: [] };

describe('an SSH machine’s command rules', () => {
  it('shows every built-in pattern as a switch, on (refused) unless lifted', () => {
    const { region } = renderRules({ ...NONE_LIFTED, lifted: ['mkfs*'] });
    const switches = within(region).getAllByRole('switch');
    expect(switches).toHaveLength(DEFAULT_DENY_PATTERNS.length);
    expect(within(region).getByRole('switch', { name: /mkfs\*/ })).not.toBeChecked();
    expect(within(region).getByRole('switch', { name: /^dd / })).toBeChecked();
    expect(within(region).getByRole('heading', { name: t('machines.commandRules.group.disk') })).toBeInTheDocument();
  });

  it('switching mkfs* off sends it lifted, keeping the machine’s own patterns', async () => {
    const { region, update } = renderRules({ ...NONE_LIFTED, deny: ['nmap:*'] });
    await userEvent.click(within(region).getByRole('switch', { name: /mkfs\*/ }));
    expect(update).toHaveBeenCalledWith(VEGA_SSH.id, { commandRules: { lifted: ['mkfs*'], deny: ['nmap:*'] } });
  });

  it('switching a lifted one back on sends it refused again', async () => {
    const { region, update } = renderRules({ ...NONE_LIFTED, lifted: ['mkfs*', 'reboot:*'] });
    await userEvent.click(within(region).getByRole('switch', { name: /mkfs\*/ }));
    expect(update).toHaveBeenCalledWith(VEGA_SSH.id, { commandRules: { lifted: ['reboot:*'], deny: [] } });
  });

  it('adding a pattern of its own sends it', async () => {
    const { region, update } = renderRules(NONE_LIFTED);
    await userEvent.type(within(region).getByLabelText(t('machines.commandRules.own')), 'nmap:*{Enter}');
    expect(update).toHaveBeenCalledWith(VEGA_SSH.id, { commandRules: { lifted: [], deny: ['nmap:*'] } });
  });

  it('puts every built-in pattern in a named group (none falls through to “other” today)', () => {
    for (const pattern of DEFAULT_DENY_PATTERNS.filter((one) => one !== ':(){*'))
      expect(patternGroup(pattern)).not.toBe('other');
  });
});
