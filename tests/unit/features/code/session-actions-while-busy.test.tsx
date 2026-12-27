/**
 * Backlog session-actions-locked-while-busy (2026-12-07): renaming, switching chats and starting a new one were
 * grayed out until the open chat's turn (or its subagents) finished. They work while it runs: the chat keeps running in
 * the background (as when a view is left) and opening it again re-attaches. Only Delete of the running chat waits.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { t } from '../../../../src/copy/index.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { SessionPicker } from '../../../../src/features/code/views/sessions/SessionPicker.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { TestProviders, createTestServices } from '../../shell/harness.tsx';

afterEach(cleanup);

function setup() {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const api = handle.client;
  const agent = createAgentController({
    api,
    backend: createServerWorkspace({ api, projectId: SAMPLE_PROJECT_ID, languageServer: true }),
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
  return { handle, api, agent };
}

describe('the session picker while the open chat is busy', () => {
  it.each([['a turn and its subagents'], ['only subagents']])(
    'keeps switch, New and Rename enabled and switches with switchTo (%s)',
    async () => {
      const { handle, api, agent } = setup();
      await agent.start();
      const session = agent.state().session;
      if (session === null) throw new Error('no session');
      const other = await api.startCodeSession(SAMPLE_PROJECT_ID, { toolHost: session.toolHost });
      const switchTo = vi.spyOn(agent, 'switchTo').mockResolvedValue();
      const newSession = vi.spyOn(agent, 'newSession').mockResolvedValue();
      render(
        <TestProviders services={createTestServices({ api, apiHandle: handle })}>
          <SessionPicker agent={agent} session={session} running />
        </TestProviders>,
      );
      const picker = await screen.findByRole('combobox', { name: t('code.agent.sessions.label') });
      await waitFor(() => {
        expect(picker.querySelector(`option[value="${other.id}"]`)).not.toBeNull();
      });
      expect(picker).toBeEnabled();
      expect(screen.getByRole('button', { name: t('code.agent.sessions.new') })).toBeEnabled();
      expect(screen.getByRole('button', { name: t('code.agent.sessions.rename') })).toBeEnabled();
      const user = userEvent.setup();
      await user.selectOptions(picker, other.id);
      expect(switchTo).toHaveBeenCalledWith(other.id);
      await user.click(screen.getByRole('button', { name: t('code.agent.sessions.new') }));
      expect(newSession).toHaveBeenCalledTimes(1);
      agent.dispose();
      handle.dispose();
    },
  );

  it('starts a new chat while a turn runs: the turn is left running on its own chat, not shown in the new one', async () => {
    const { handle, agent } = setup();
    await agent.start();
    const first = agent.state().session?.id ?? '';
    const sending = agent.send('hello');
    await waitFor(() => {
      expect(agent.state().running).toBe(true);
    });
    await agent.newSession();
    expect(agent.state().session?.id).not.toBe(first);
    expect(agent.state().running).toBe(false);
    await sending;
    expect(agent.state().session?.id).not.toBe(first);
    expect(agent.state().messages.some((m) => m.role === 'user' && m.content === 'hello')).toBe(false);
    agent.dispose();
    handle.dispose();
  });
});
