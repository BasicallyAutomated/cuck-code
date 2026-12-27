/**
 * The composer with `chat.richComposer` on: the message field is the rich-text editor in its composer variant inside
 * the ComposerField pill; what it sends is markdown (Enter sends, as in the plain field); a sent message clears it
 * and leaves focus in it. Off (the default): rich-composer-off.test.tsx.
 * Since one chat step 17 (owner-approved test update) this is the new chat's composer, the one the Chat tab keeps.
 */
import type { Editor } from '@tiptap/core';
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { createRef } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { NewChatView } from '../../../../src/features/chat/NewChatView.tsx';
import { readChatLocationState } from '../../../../src/features/chat/navigation.ts';
import {
  createChatTestEnv,
  disposeChatTestEnvs,
  renderWithChat,
  stubJsdomScrollerHeight,
} from '../../chat/harness.tsx';
import { screen } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    chat: { richComposer: true },
    // New chat starts a chat on sessions (one chat, step 17).
    code: { enabled: true },
  }),
);

stubJsdomScrollerHeight();

class NoResizeObserver {
  observe(): void {
    // jsdom lays nothing out.
  }
  unobserve(): void {
    // Nothing observed.
  }
  disconnect(): void {
    // Nothing observed.
  }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoResizeObserver);
});

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.unstubAllGlobals();
});

const editorOf = (element: HTMLElement): Editor => (element as unknown as { readonly editor: Editor }).editor;

describe('the rich composer', () => {
  it('writes rich text, sends it as markdown with Enter, and clears', async () => {
    const env = createChatTestEnv();
    let state: unknown = null;
    function Spy() {
      state = useLocation().state;
      return null;
    }
    renderWithChat(
      env,
      <MemoryRouter initialEntries={['/chat']}>
        <NewChatView
          initialFocus={null}
          compact={false}
          touch={false}
          sendOnEnter
          composerRef={createRef()}
          scopeRef={createRef()}
          composerShortcuts=""
          short={false}
        />
        <Spy />
      </MemoryRouter>,
    );
    const field = await screen.findByRole('textbox', { name: t('chat.composer.label') });
    expect(field).toHaveAttribute('contenteditable', 'true');
    expect(field.closest('[data-ui="composer-field"]')).not.toBeNull();
    act(() => {
      // (No focus: jsdom cannot measure the caret ProseMirror would scroll to.)
      editorOf(field)
        .chain()
        .insertContent([
          { type: 'text', text: 'Make it ' },
          { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
        ])
        .run();
    });
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
    });
    // The message went as markdown: the new chat opens with it, to be sent there.
    await waitFor(() => {
      expect(readChatLocationState(state).opening?.text).toBe('Make it **bold**');
    });
    await waitFor(() => {
      expect(field).toHaveTextContent('');
    });
  });
});
