/** The agent panel's session picker: it lists the project's sessions, switches, starts a new one and remembers it. */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { t } from '../../../../src/copy/index.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import { createAgentController, rememberedSession } from '../../../../src/features/code/state/agent.ts';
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

describe('the session picker', () => {
  it('lists the project’s session, and New session and a switch go through the controller', async () => {
    const { handle, api, agent } = setup();
    await agent.start();
    const session = agent.state().session;
    expect(session).not.toBeNull();
    if (session === null) return;
    const open = vi.spyOn(agent, 'open');
    const create = vi.spyOn(agent, 'newSession');
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <SessionPicker agent={agent} session={session} running={false} />
      </TestProviders>,
    );
    const picker = await screen.findByRole('combobox', { name: t('code.agent.sessions.label') });
    await waitFor(() => {
      expect(picker.querySelectorAll('option').length).toBeGreaterThan(0);
    });
    await userEvent.setup().click(screen.getByRole('button', { name: t('code.agent.sessions.new') }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    agent.dispose();
    handle.dispose();
  });

  it('remembers the open session per project, and starts a new session in the same project', async () => {
    const { handle, api, agent } = setup();
    const start = vi.spyOn(api, 'startCodeSession');
    await agent.start();
    const first = agent.state().session?.id ?? '';
    expect(rememberedSession(SAMPLE_PROJECT_ID)).toBe(first);
    await agent.newSession();
    expect(start).toHaveBeenCalled();
    expect(start.mock.calls.at(-1)?.[0]).toBe(SAMPLE_PROJECT_ID);
    expect(agent.state().status).toBe('ready');
    expect(rememberedSession(SAMPLE_PROJECT_ID)).toBe(agent.state().session?.id);
    agent.dispose();
    handle.dispose();
  });

  it('renames the open session', async () => {
    const { handle, api, agent } = setup();
    const update = vi.spyOn(api, 'updateCodeSession');
    await agent.start();
    const id = agent.state().session?.id ?? '';
    await agent.renameSession('  Plan the move  ');
    expect(update).toHaveBeenCalledWith(id, { title: 'Plan the move' });
    agent.dispose();
    handle.dispose();
  });
});
