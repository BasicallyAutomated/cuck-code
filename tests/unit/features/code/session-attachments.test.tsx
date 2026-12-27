/**
 * Files on a chat on sessions, as the Chat tab had them (one-chat step 15; lane S 14a's `attachmentIds`): the projectless
 * chat page (the Chat tab's surface) has the Add menu, files dragged over the composer open the drop area, a dropped file
 * uploads and shows as a chip, and the send carries it (`sendCodeMessage` with its id), then the chip goes. Negative
 * control: before this change the projectless composer had no Add menu and sent words only.
 */
import { cleanup, createEvent, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { attachments: true } }),
);

afterEach(cleanup);

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

describe('files on a chat on sessions', () => {
  it('Add, the drop area, the chip, and the send carrying the file', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    const sendCodeMessage = vi.fn(handle.client.sendCodeMessage);
    renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
      services: createTestServices({ api: { ...handle.client, sendCodeMessage }, apiHandle: handle, markdown }),
      layout: createFakeLayoutController('expanded'),
    });
    const field = await waitFor(
      () => {
        const box = screen.getByRole('textbox', { name: t('code.chats.composerLabel') });
        expect(box).toBeEnabled();
        return box;
      },
      { timeout: 5000 },
    );
    fireEvent.click(screen.getByRole('button', { name: t('chat.composer.add') }));
    expect(await screen.findByRole('menuitem', { name: t('chat.composer.addFiles') })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    // Files dragged over the composer open the drop area; a file dropped there uploads and waits as a chip.
    const enter = createEvent.dragEnter(field);
    Object.defineProperty(enter, 'dataTransfer', { value: { types: ['Files'] } });
    fireEvent(field, enter);
    const input = await waitFor(() => {
      const found = document.querySelector<HTMLInputElement>('input[type="file"]');
      if (found === null) throw new Error('no drop area');
      return found;
    });
    const file = new File(['the trip notes'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByRole('list', { name: t('chat.composer.files') })).toBeTruthy();

    fireEvent.change(field, { target: { value: 'Plan a trip' } });
    await waitFor(
      () => {
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(sendCodeMessage).toHaveBeenCalled();
      },
      { timeout: 5000 },
    );
    expect(sendCodeMessage.mock.calls[0]?.[1]).toMatchObject({
      content: 'Plan a trip',
      attachmentIds: [expect.any(String)],
    });
    await waitFor(() => {
      expect(screen.queryByRole('list', { name: t('chat.composer.files') })).toBeNull();
    });
    cleanup();
    handle.dispose();
  });
});
