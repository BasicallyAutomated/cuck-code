/**
 * The chat's API accounts per platform against the in-process mock backend (2026-12-09, backlog
 * `pick-api-key-accounts-per-harness`): on this app's agent each platform's keys are listed by name under its heading
 * with the pool's default first, and a pick is saved on the session; on OpenCode each platform's accounts are ticked
 * (one per platform) and the chat's model list (the runs-on answer) becomes the ticked platform's models. Negative
 * control: on Claude Code there is no such menu (its own Claude account menu picks there).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { UpdateCodeSessionRequest } from '../../../api/contract/index.ts';
import { createInProcessApiClient } from '../../../api/index.ts';
import { t } from '../../../copy/index.ts';
import { SAMPLE_SESSION_ID } from '../../../mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../../../tests/unit/shell/harness.tsx';
import { AccountPicksMenu } from './AccountPicksMenu.tsx';

afterEach(() => {
  cleanup();
});

async function setup(runsOn: { readonly claudeCode: boolean } | { readonly harness: 'opencode' }) {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  await handle.client.setCodeSessionRunsOn(SAMPLE_SESSION_ID, { peer: null, ...runsOn });
  const updates: UpdateCodeSessionRequest[] = [];
  const api = {
    ...handle.client,
    updateCodeSession: (...args: Parameters<typeof handle.client.updateCodeSession>) => {
      updates.push(args[1]);
      return handle.client.updateCodeSession(...args);
    },
  };
  render(
    <TestProviders services={createTestServices({ api, apiHandle: handle })}>
      <AccountPicksMenu sessionId={SAMPLE_SESSION_ID} />
    </TestProviders>,
  );
  return { updates, client: handle.client };
}

const item = (name: string) => t('code.agent.accountPicks.item', { name, state: t('code.agent.accountPicks.active') });

describe('the chat’s API accounts per platform', () => {
  it('on this app’s agent: each platform’s keys by name under its heading, and a pick saved on the session', async () => {
    const { updates } = await setup({ claudeCode: false });
    const none = t('code.agent.accountPicks.label', { name: t('code.agent.accountPicks.poolDefault') });
    fireEvent.click(await screen.findByRole('button', { name: none }));
    expect(screen.getByRole('group', { name: t('code.agent.accountPicks.platforms.anthropic') })).toBeTruthy();
    const fireworks = screen.getByRole('group', { name: t('code.agent.accountPicks.platforms.fireworks') });
    expect(fireworks.textContent).toContain(t('code.agent.accountPicks.platformDefault'));
    expect(screen.getAllByRole('menuitem', { name: t('code.agent.accountPicks.platformDefault') })).toHaveLength(2);
    expect(screen.getByRole('menuitem', { name: item('Anthropic work') })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: item('Fireworks team') }));
    await waitFor(() => {
      expect(updates).toEqual([
        { accountPick: { harness: 'cuck-code', vendor: 'fireworks', accountId: 'ai-account-fw-2' } },
      ]);
    });
    expect(
      await screen.findByRole('button', { name: t('code.agent.accountPicks.label', { name: 'Fireworks team' }) }),
    ).toBeTruthy();
  });

  it('on OpenCode: ticks one account per platform, and the model list becomes the ticked platform’s', async () => {
    const { updates, client } = await setup({ harness: 'opencode' });
    const before = (await client.getCodeSessionRunsOn(SAMPLE_SESSION_ID)).engine;
    expect(before.kind === 'harness' && before.models.some((model) => model.id.startsWith('local/'))).toBe(true);
    const all = t('code.agent.accountPicks.openCodeLabel', { name: t('code.agent.accountPicks.allAccounts') });
    fireEvent.click(await screen.findByRole('button', { name: all }));
    expect(screen.getByRole('group', { name: t('code.agent.accountPicks.platforms.local') })).toBeTruthy();
    // No pool default on OpenCode: every account is a tick.
    expect(screen.queryByRole('menuitem', { name: t('code.agent.accountPicks.platformDefault') })).toBeNull();
    const team = screen.getByRole('menuitemcheckbox', { name: item('Fireworks team') });
    expect(team.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(team);
    await waitFor(() => {
      expect(updates).toEqual([
        { accountPick: { harness: 'opencode', vendor: 'fireworks', accountId: 'ai-account-fw-2' } },
      ]);
    });
    const label = t('code.agent.accountPicks.openCodeLabel', { name: 'Fireworks team' });
    fireEvent.click(await screen.findByRole('button', { name: label }));
    expect(screen.getByRole('menuitemcheckbox', { name: item('Fireworks team') }).getAttribute('aria-checked')).toBe(
      'true',
    );
    const after = (await client.getCodeSessionRunsOn(SAMPLE_SESSION_ID)).engine;
    if (after.kind !== 'harness') throw new Error('not on OpenCode');
    expect(after.account.label).toBe('Fireworks team');
    expect(after.models.length).toBeGreaterThan(0);
    expect(after.models.every((model) => model.id.startsWith('fireworks/') && model.note === 'Fireworks team')).toBe(
      true,
    );
    // Ticked again: cleared, every account (and model) again.
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: item('Fireworks team') }));
    await waitFor(() => {
      expect(updates.at(-1)).toEqual({ accountPick: { harness: 'opencode', vendor: 'fireworks', accountId: null } });
    });
    expect(await screen.findByRole('button', { name: all })).toBeTruthy();
  });

  it('negative control: on Claude Code there is no such menu', async () => {
    const { client } = await setup({ claudeCode: true });
    expect((await client.getCodeSessionAccountPicks(SAMPLE_SESSION_ID)).harness).toBeNull();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /API keys|Accounts:/ })).toBeNull();
    });
  });
});
