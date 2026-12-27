/**
 * The canvas on a chat on sessions with `chat.richCanvas` on (one chat, lane 17c coverage audit; the old assistant
 * view's canvas-rich.test.tsx): the document opens in the rich-text editor, and edits autosave as markdown through
 * the documents API. The markdown editor's cases pin the switch off (one-chat-canvas-flow.test.tsx).
 */
import type { Editor } from '@tiptap/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SessionThread } from '../../../../src/features/chat/sessions/SessionThread.tsx';
import { CANVAS_REPLY } from '../../../../src/mocks/chat.mock.ts';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';
import { requested } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { canvas: true, richCanvas: true },
  }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

const editorOf = (element: HTMLElement): Editor => (element as unknown as { readonly editor: Editor }).editor;

describe('the canvas on a chat on sessions, rich text', () => {
  it('opens the document as rich text, and edits autosave as markdown', async () => {
    const env = createChatTestEnv();
    const chat = await env.services.api.startProjectlessChat({});
    render(
      <TestProviders services={env.services}>
        <MemoryRouter initialEntries={[`/chat/${chat.id}`]}>
          <Routes>
            <Route
              path="/chat/:id"
              element={<SessionThread id={chat.id} compact={false} fallback={() => <p>chat store view</p>} />}
            />
          </Routes>
        </MemoryRouter>
      </TestProviders>,
    );
    const field = await waitFor(
      () => {
        const box = screen.getByRole('textbox', { name: t('code.chats.composerLabel') });
        expect(box).toBeEnabled();
        return box;
      },
      { timeout: 8000 },
    );
    fireEvent.change(field, { target: { value: 'Please draft a launch plan' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    const pane = await screen.findByRole(
      'region',
      { name: t('chat.canvas.region', { title: CANVAS_REPLY.title }) },
      { timeout: 8000 },
    );
    const body = await within(pane).findByRole('textbox', { name: t('chat.canvas.bodyLabel') });
    expect(body).toHaveAttribute('contenteditable', 'true');
    await waitFor(() => {
      expect(body).toHaveTextContent('Reach 2,000 active teams');
    });
    expect(within(pane).getByRole('button', { name: t('ui.richText.format.markdown') })).toBeInTheDocument();
    act(() => {
      // (No focus: jsdom cannot measure the caret ProseMirror would scroll to.)
      editorOf(body)
        .chain()
        .setTextSelection(editorOf(body).state.doc.content.size - 1)
        .insertContent(' Done.')
        .run();
    });
    await waitFor(
      () => {
        expect(within(pane).getByText(t('ui.documentEditor.save.saved'))).toBeVisible();
      },
      { timeout: 6000 },
    );
    expect(await requested(env)).toContain('updateDocument');
  });
});
