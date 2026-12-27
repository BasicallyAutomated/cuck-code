/**
 * Renders one open conversation (ConversationView, its timeline and composer) or the conversation list against the
 * in-process MockBackend and markdown engine, for the power-feature tests (on and off).
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import { createRef } from 'react';
import { t } from '../../../../src/copy/index.ts';
import { MemoryRouter } from 'react-router';

import { ConversationView } from '../../../../src/features/chat/ConversationView.tsx';
import { NewChatView } from '../../../../src/features/chat/NewChatView.tsx';
import { ConversationList } from '../../../../src/features/chat/sidebar/ConversationList.tsx';
import type { LayoutController } from '../../../../src/lib/layout.ts';
import { renderWithChat, settle, type ChatTestEnv } from '../../chat/harness.tsx';

export function openConversation(
  env: ChatTestEnv,
  conversationId: string,
  layout?: LayoutController,
  /** The URL's search (`?canvas=doc-1`). */
  search = '',
) {
  return renderWithChat(
    env,
    <MemoryRouter initialEntries={[`/chat/${conversationId}${search}`]}>
      <ConversationView
        conversationId={conversationId}
        initialFocus={null}
        compact={false}
        touch={false}
        sendOnEnter
        showTimestamps
        density="comfortable"
        composerRef={createRef()}
        scopeRef={createRef()}
        composerShortcuts=""
      />
    </MemoryRouter>,
    layout,
  );
}

/** /chat with no conversation (NewChatView). */
export function openNewChat(env: ChatTestEnv, layout?: LayoutController) {
  return renderWithChat(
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
    </MemoryRouter>,
    layout,
  );
}

export function openList(env: ChatTestEnv) {
  return renderWithChat(
    env,
    <MemoryRouter>
      <ConversationList activeId={null} onChoose={() => undefined} />
    </MemoryRouter>,
  );
}

/** The message article at `index` as it is now (Virtuoso may replace an item's element). */
/** Messenger mode's list: switches it to Messages (direct, groups, channels; A2.40, UI-SPEC § 8). */
export async function showMessages(): Promise<void> {
  const segment = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>('[data-ui="segment"]')].find((candidate) =>
      candidate.textContent.startsWith(t('chat.sidebar.views.messages')),
    );
    if (found === undefined) throw new Error('no Messages segment');
    return found;
  });
  fireEvent.click(segment);
}

export function row(index: number): HTMLElement {
  const found = document.querySelectorAll<HTMLElement>('[role="feed"] > article')[index];
  if (!found) throw new Error(`no message ${String(index)}`);
  return found;
}

/** Waits until the conversation's messages are on screen. */
export async function waitForMessages(count: number): Promise<void> {
  await waitFor(
    () => {
      expect(document.querySelectorAll('[role="feed"] > article')).toHaveLength(count);
    },
    { timeout: 5_000 },
  );
  await settle();
}

/** The endpoints the backend served so far. */
export async function requested(env: ChatTestEnv): Promise<Set<string>> {
  return new Set((await env.apiHandle.requestLog()).map((entry) => entry.endpoint));
}

/** The control labelled `label` inside `container` (aria-label), found without accessibility queries. */
export function labelled(container: HTMLElement, label: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('[aria-label]')].find(
    (element) => element.getAttribute('aria-label') === label,
  );
  if (!found) throw new Error(`nothing labelled "${label}"`);
  return found;
}

export { screen };
