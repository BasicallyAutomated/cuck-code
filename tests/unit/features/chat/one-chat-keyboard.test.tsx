/**
 * The keyboard on a chat on sessions (one chat 17d; tests/e2e/chat/keyboard.spec.ts asserts the same in a browser):
 *  - Ctrl+End from the conversation reaches the composer, Ctrl+Home its history's "Load earlier", else the page's
 *    heading (the transcript's `onExitEnd` / `onExitStart`, which the page now gives it);
 *  - the history edge hands focus on: a "Load earlier" whose page fails gives it to the Retry in its place, and that
 *    Retry gives it back to "Load earlier" (busy while the page loads), never to the page.
 *
 * Negative control: after one chat step 17 the page gave the transcript no exits (both keys did nothing), and the edge
 * swapped its controls with focus falling to <body>.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChatTranscriptProps } from '@cuckcode/chat-ui';
import type { Message } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { HistoryEdge } from '../../../../src/features/code/views/HistoryEdge.tsx';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders, createTestServices } from '../../shell/harness.tsx';
import { exchange, openChatWithMessages } from './one-chat-history.tsx';

/** The transcript's props as the page gave them (its exits are what the keys call). */
const given: { current: ChatTranscriptProps | null } = { current: null };

vi.mock('@cuckcode/chat-ui', async (importOriginal) => {
  const kit = await importOriginal<typeof import('@cuckcode/chat-ui')>();
  const Original = kit.ChatTranscript;
  return {
    ...kit,
    ChatTranscript: (props: ChatTranscriptProps) => {
      given.current = props;
      return <Original {...props} />;
    },
  };
});

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { code: { enabled: true } }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
  given.current = null;
});

const composer = () => screen.getByRole('textbox', { name: t('code.chats.composerLabel') });

describe('the keyboard on a chat on sessions', () => {
  it('Ctrl+End reaches the composer; Ctrl+Home the heading when there is no earlier history', async () => {
    await openChatWithMessages((chatId) => exchange(chatId));
    expect(await screen.findByText('Here it is.', {}, { timeout: 8000 })).toBeTruthy();
    act(() => {
      given.current?.onExitEnd?.();
    });
    expect(document.activeElement).toBe(composer());
    act(() => {
      given.current?.onExitStart?.();
    });
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('Ctrl+Home reaches "Load earlier" when the chat has earlier history', async () => {
    const older = (chatId: string): Message[] => exchange(chatId, { id: 't0:in' }, { id: 't0' });
    await openChatWithMessages((chatId) => exchange(chatId), undefined, older);
    const loadEarlier = await screen.findByRole(
      'button',
      { name: t('code.agent.history.loadEarlier') },
      { timeout: 8000 },
    );
    act(() => {
      given.current?.onExitStart?.();
    });
    expect(document.activeElement).toBe(loadEarlier);
  });
});

describe('the history edge hands focus on', () => {
  const messages = [{ id: 'm1' } as Message];
  const services = createTestServices();
  const draw = (state: Parameters<typeof HistoryEdge>[0]['state'], loadOlder = vi.fn()) => (
    <TestProviders services={services}>
      <HistoryEdge agent={{ loadOlder }} state={state} />
    </TestProviders>
  );

  it('from "Load earlier" to the Retry of its failed page, and back to "Load earlier"', async () => {
    const loadOlder = vi.fn(() => Promise.resolve());
    const view = render(draw({ messages, older: 'c1', loadingOlder: false, olderError: null }, loadOlder));
    const loadEarlier = screen.getByRole('button', { name: t('code.agent.history.loadEarlier') });
    loadEarlier.focus();
    // Pressed: busy while the page loads, still the focused control, and the edge says it is loading.
    view.rerender(draw({ messages, older: 'c1', loadingOlder: true, olderError: null }, loadOlder));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t('code.agent.history.loadEarlier') }));
    expect(screen.getByText(t('code.agent.history.loadingEarlier')).closest('[role="status"]')).not.toBeNull();
    // The page failed: the Retry takes its place, and focus.
    view.rerender(
      draw(
        {
          messages,
          older: 'c1',
          loadingOlder: false,
          olderError: { code: 'network', message: 'x', retryable: true, requestId: 'r1' },
        },
        loadOlder,
      ),
    );
    const retry = screen.getByRole('button', { name: t('errors.retry') });
    await waitFor(() => {
      expect(document.activeElement).toBe(retry);
    });
    fireEvent.click(retry);
    expect(loadOlder).toHaveBeenCalledTimes(1);
    // Retry pressed: "Load earlier" (busy) is back in its place, with focus.
    view.rerender(draw({ messages, older: 'c1', loadingOlder: true, olderError: null }, loadOlder));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: t('code.agent.history.loadEarlier') }));
    });
  });
});
