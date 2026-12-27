/** The picker's Delete action: confirm names the chat → API → list drops it → the open chat moves on; answering → stop first. */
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

async function setup(running: boolean) {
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
  await agent.start();
  const first = agent.state().session?.id ?? '';
  await agent.newSession();
  const session = agent.state().session;
  if (session === null) throw new Error('no session');
  const open = vi.spyOn(agent, 'open').mockResolvedValue();
  const stop = vi.spyOn(agent, 'stop').mockReturnValue();
  const remove = vi.spyOn(api, 'deleteCodeSession');
  render(
    <TestProviders services={createTestServices({ api, apiHandle: handle })}>
      <SessionPicker agent={agent} session={session} running={running} />
    </TestProviders>,
  );
  await screen.findByRole('combobox', { name: t('code.agent.sessions.label') });
  return { handle, agent, first, session, open, stop, remove };
}

describe('deleting a session from the picker', () => {
  it('asks naming the chat, deletes on confirm, and opens the next chat', async () => {
    const { handle, agent, first, session, open, remove } = await setup(false);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('code.agent.sessions.delete') }));
    const title = session.title === '' ? t('code.agent.sessions.untitled') : session.title;
    expect(await screen.findByText(t('code.agent.sessions.deleteTitle', { title }))).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: t('code.agent.sessions.deleteConfirm') }));
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith(session.id);
    });
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith(first);
    });
    agent.dispose();
    handle.dispose();
  });

  it('asks to stop an answering chat first and does not call the API', async () => {
    const { handle, agent, stop, remove } = await setup(true);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('code.agent.sessions.delete') }));
    expect(await screen.findByText(t('code.agent.sessions.deleteRunningTitle'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('code.agent.sessions.stop') }));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    agent.dispose();
    handle.dispose();
  });
});
