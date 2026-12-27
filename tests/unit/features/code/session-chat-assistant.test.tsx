/**
 * The assistant of an open chat on sessions can be changed (one chat, lane 15d item 5; `chat.assistantPicker`): the
 * chat's header has the Chat tab's assistant picker, showing the session's assistant (`CodeSession.assistantId`), and
 * a pick goes to the session (`updateCodeSession { assistantId }`, null for the default), applying from its next
 * message. Over the projectless chat page (the Chat tab's surface) and the in-process mock backend.
 *
 * Negative control: before this change the assistant was chosen at New chat only; the open chat had no picker.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { SEED_ASSISTANTS } from '../../../../src/mocks/agents.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { assistantPicker: true } }),
);

afterEach(cleanup);

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

describe('the assistant of a chat on sessions', () => {
  it('shows the session’s assistant and changes it on the session', async () => {
    const [first, second] = SEED_ASSISTANTS;
    if (first === undefined || second === undefined) throw new Error('two seeded assistants expected');
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({ assistantId: first.id });
    const update = vi.fn(handle.client.updateCodeSession);
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services: createTestServices({
        api: { ...handle.client, updateCodeSession: update },
        apiHandle: handle,
        markdown,
      }),
      layout: createFakeLayoutController('expanded'),
    });
    const picker = await screen.findByRole('combobox', { name: t('chat.agent.assistant.label') }, { timeout: 5000 });
    expect(picker.textContent).toContain(first.name);

    const user = userEvent.setup();
    await user.click(picker);
    await user.click(await screen.findByRole('option', { name: new RegExp(second.name) }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith(chat.id, { assistantId: second.id });
    });
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: t('chat.agent.assistant.label') }).textContent).toContain(
        second.name,
      );
    });
    expect((await handle.client.getCodeSession(chat.id)).assistantId).toBe(second.id);

    await user.click(screen.getByRole('combobox', { name: t('chat.agent.assistant.label') }));
    await user.click(await screen.findByRole('option', { name: new RegExp(t('chat.agent.assistant.default')) }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith(chat.id, { assistantId: null });
    });
    cleanup();
    handle.dispose();
  });
});
