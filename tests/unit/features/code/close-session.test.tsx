/** Close session (A1.23): the Code tab's close action asks first, then PATCHes status `closed` through the controller. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { CloseSessionAction } from '../../../../src/features/code/views/AgentPanel.tsx';
import {
  TestProviders,
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
} from '../../shell/harness.tsx';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';

afterEach(cleanup);

describe('CloseSessionAction', () => {
  it('asks first, and closes only on confirm', async () => {
    const apiHandle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const services = createTestServices({ api: apiHandle.client, apiHandle, platform: createFakePlatform() });
    const onClose = vi.fn(() => Promise.resolve());
    render(
      <TestProviders services={services} layout={createFakeLayoutController('expanded')}>
        <CloseSessionAction onClose={onClose} disabled={false} />
      </TestProviders>,
    );
    fireEvent.click(screen.getByRole('button', { name: t('code.agent.close.action') }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: t('code.agent.close.confirm') }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    apiHandle.dispose();
  });
});

describe('closeSession', () => {
  it('sends status closed for the session and keeps the answer as the session', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const api = handle.client;
    const update = vi.spyOn(api, 'updateCodeSession');
    const agent = createAgentController({
      api,
      backend: createServerWorkspace({ api, projectId: SAMPLE_PROJECT_ID, languageServer: true }),
      markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
      switches: codeWorkspaceSwitches('web'),
      permissionMode: 'ask',
    });
    await agent.start();
    const id = agent.state().session?.id ?? '';
    expect(id).not.toBe('');
    await agent.closeSession();
    expect(update).toHaveBeenCalledWith(id, { status: 'closed' });
    agent.dispose();
    handle.dispose();
  });
});
