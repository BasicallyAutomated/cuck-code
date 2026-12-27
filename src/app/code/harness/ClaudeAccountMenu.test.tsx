/**
 * The chat's Claude account menu against the in-process mock backend (2026-11-29): it shows beside the Harness
 * menu only while the harness is Claude Code (negative control: on Cuck Code there is none), its first entry follows
 * the project's account, each account says whether it is active or out, and a pick is saved on the session
 * (`updateCodeSession { claudeAccountId }`). The out-of-usage reply's action moves the chat to another active account.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { UpdateCodeSessionRequest } from '../../../api/contract/index.ts';
import { createInProcessApiClient } from '../../../api/index.ts';
import { t } from '../../../copy/index.ts';
import { SAMPLE_CLAUDE_ACCOUNTS, SAMPLE_SESSION_ID } from '../../../mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../../../tests/unit/shell/harness.tsx';
import { ClaudeAccountMenu, SwitchAccountAction } from './ClaudeAccountMenu.tsx';
import { HarnessMenu } from './HarnessMenu.tsx';

afterEach(() => {
  cleanup();
});

const [PROJECT, STUDIO, HOME] = SAMPLE_CLAUDE_ACCOUNTS;

async function setup() {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  // The sample chat runs here, on this app's agent.
  await handle.client.setCodeSessionRunsOn(SAMPLE_SESSION_ID, { peer: null, claudeCode: false });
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
      <HarnessMenu sessionId={SAMPLE_SESSION_ID} running={false} />
      <ClaudeAccountMenu sessionId={SAMPLE_SESSION_ID} running={false} />
      <SwitchAccountAction sessionId={SAMPLE_SESSION_ID} />
    </TestProviders>,
  );
  return { updates };
}

const accountButton = (name: string) =>
  screen.findByRole('button', { name: t('code.agent.claudeAccount.label', { name }) });
const harness = (name: string) => screen.findByRole('button', { name: t('code.agent.harness.label', { name }) });

describe('the chat’s Claude account menu', () => {
  it('shows only on Claude Code, follows the project’s account, and saves a pick on the session', async () => {
    if (PROJECT === undefined || STUDIO === undefined || HOME === undefined) throw new Error('the sample accounts');
    const { updates } = await setup();
    // On Cuck Code: no account menu (the negative control).
    await harness(t('code.agent.harness.cuckCode'));
    expect(
      screen.queryByRole('button', { name: new RegExp(t('code.agent.claudeAccount.label', { name: '' })) }),
    ).toBeNull();

    fireEvent.click(await harness(t('code.agent.harness.cuckCode')));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.claudeCodeItem') }));
    const projects = t('code.agent.claudeAccount.followsProject', { name: PROJECT.label });
    fireEvent.click(await accountButton(projects));
    // The project's account first (checked), with its state; then each account with its state.
    const first = await screen.findByRole('menuitem', {
      name: new RegExp(t('code.agent.claudeAccount.projectItem', { name: PROJECT.label }).replace(/[()]/g, '\\$&')),
    });
    expect(first.textContent).toContain(t('code.agent.claudeAccount.outUntil', { time: '' }).trim());
    const studio = await screen.findByRole('menuitem', {
      name: t('code.agent.claudeAccount.item', { name: STUDIO.label, state: t('code.agent.claudeAccount.active') }),
    });
    expect(
      screen.getByRole('menuitem', {
        name: t('code.agent.claudeAccount.item', { name: HOME.label, state: t('code.agent.claudeAccount.active') }),
      }),
    ).toBeTruthy();
    fireEvent.click(studio);
    await waitFor(() => {
      expect(updates).toEqual([{ claudeAccountId: STUDIO.id }]);
    });
    expect(await accountButton(STUDIO.label)).toBeTruthy();
    // The reply's action goes once the chat runs as an account that can answer.
    await waitFor(() => {
      expect(
        screen.queryByRole('button', {
          name: new RegExp(`^${t('code.agent.claudeAccount.switchTo', { name: '' }).trim()}`),
        }),
      ).toBeNull();
    });

    // Back on Cuck Code: the menu goes (the pick stays on the session for when Claude Code returns).
    fireEvent.click(await harness(t('code.agent.harness.claudeCode')));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.cuckCodeItem') }));
    await harness(t('code.agent.harness.cuckCode'));
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: t('code.agent.claudeAccount.label', { name: STUDIO.label }) }),
      ).toBeNull();
    });
  });

  it('“Switch this chat to …” moves the chat off an account that ran out', async () => {
    if (STUDIO === undefined) throw new Error('the sample accounts');
    const { updates } = await setup();
    fireEvent.click(await harness(t('code.agent.harness.cuckCode')));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.claudeCodeItem') }));
    fireEvent.click(
      await screen.findByRole('button', { name: t('code.agent.claudeAccount.switchTo', { name: STUDIO.label }) }),
    );
    await waitFor(() => {
      expect(updates).toEqual([{ claudeAccountId: STUDIO.id }]);
    });
    expect(await accountButton(STUDIO.label)).toBeTruthy();
  });
});
