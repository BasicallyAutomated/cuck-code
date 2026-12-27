/**
 * One chat plan item "the Chat Composer becomes messenger-only": New chat writes in the session composer (the one
 * ChatComposer line, src/app/chat-surface/composer), with the rich editor in it when `chat.richComposer` is on; the
 * Chat tab's own Composer is the messenger's only: ./messenger-composer.test.tsx.
 *
 * Negative control: with the rich composer on, New chat used the Chat tab's own field (no agent line).
 */
import { cleanup } from '@testing-library/react';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { NewChatView } from '../../../../src/features/chat/NewChatView.tsx';
import { createChatTestEnv, disposeChatTestEnvs, renderWithChat } from '../../chat/harness.tsx';
import { screen } from './conversation.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    chat: { richComposer: true },
    code: { enabled: true },
  }),
);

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

describe('New chat on the session composer', () => {
  it('New chat writes in the one chat composer line, its rich editor inside it', async () => {
    renderWithChat(
      createChatTestEnv(),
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
      </MemoryRouter>,
    );
    const field = await screen.findByRole('textbox', { name: t('chat.composer.label') });
    expect(field).toHaveAttribute('contenteditable', 'true');
    expect(field.closest('[data-ui="agent-composer"]')).not.toBeNull();
    expect(document.querySelector('[data-ui="composer-menu-trigger"]')).not.toBeNull();
  });
});
