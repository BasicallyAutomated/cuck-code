/**
 * Each chat keeps its own unsent words (2026-12-01). Type in chat A, hop to chat B (an empty
 * composer), type there, hop back to A (A's words are back), send in A (A clears, B keeps its words), and a reload
 * still has B's. Before, the composer's draft was its own state: a hop that remounted it (a projectless chat) lost it,
 * and one that kept it mounted (the project's column, the phone) showed A's words in B.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useParams } from 'react-router';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import {
  MAX_AGE_MS,
  MAX_DRAFTS,
  draftOf,
  flushDrafts,
  resetDrafts,
  setDraft,
} from '../../../../src/app/chat-surface/composer/drafts.ts';
import { Composer } from '../../../../src/features/chat/composer/Composer.tsx';
import { chatDraftKey, createChatUiStore } from '../../../../src/features/chat/state/ui-store.ts';
import { ComposerArea } from '../../../../src/features/code/views/ComposerArea.tsx';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { createSafeStorage } from '../../../../src/lib/storage.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { TestProviders, createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

beforeEach(() => {
  localStorage.clear();
  resetDrafts();
});
afterEach(cleanup);

const markdown = {
  store: { get: () => undefined, subscribe: () => () => undefined },
  openStream: () => undefined,
  closeStream: () => undefined,
  renderMessages: () => Promise.resolve(),
} as unknown as MarkdownClient;

function Page() {
  const { id } = useParams();
  // As CodePage mounts it: one page per chat, so a hop remounts it (and lost the draft before).
  return <ChatPage key={id} sessionId={id ?? ''} />;
}

const composer = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: new RegExp(t('code.chats.composerLabel')) });

/** Waits until `title`'s chat is open and its composer takes words. */
async function opened(title: string): Promise<HTMLTextAreaElement> {
  await screen.findByRole('heading', { name: title });
  await waitFor(
    () => {
      expect(composer()).toBeEnabled();
    },
    { timeout: 5000 },
  );
  return composer();
}

describe('a projectless chat’s composer keeps each chat’s draft', () => {
  it('A’s words come back after a hop to B; sending in A clears A only; a reload keeps B’s', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const a = await handle.client.updateCodeSession((await handle.client.startProjectlessChat({})).id, {
      title: 'Chat A',
    });
    const b = await handle.client.updateCodeSession((await handle.client.startProjectlessChat({})).id, {
      title: 'Chat B',
    });
    const { router } = renderRoutes([{ path: '/c/:id', element: <Page /> }], {
      services: createTestServices({ api: handle.client, apiHandle: handle, markdown }),
      layout: createFakeLayoutController('expanded'),
      initialEntries: [`/c/${a.id}`],
    });
    const hop = async (id: string, title: string): Promise<HTMLTextAreaElement> => {
      await act(() => router.navigate(`/c/${id}`));
      return opened(title);
    };

    fireEvent.change(await opened('Chat A'), { target: { value: 'half a thought for A' } });
    expect(composer()).toHaveValue('half a thought for A');

    // B opens empty: A's words never show there.
    const inB = await hop(b.id, 'Chat B');
    await waitFor(() => {
      expect(composer()).toHaveValue('');
    });
    fireEvent.change(inB, { target: { value: 'notes for B' } });

    // Back in A: its words are back.
    await hop(a.id, 'Chat A');
    await waitFor(() => {
      expect(composer()).toHaveValue('half a thought for A');
    });

    // Send in A: A clears, B keeps its words.
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await waitFor(() => {
      expect(composer()).toHaveValue('');
    });
    await hop(b.id, 'Chat B');
    await waitFor(() => {
      expect(composer()).toHaveValue('notes for B');
    });

    // A reload reads them from the device.
    flushDrafts();
    resetDrafts();
    expect(draftOf(b.id)).toBe('notes for B');
    expect(draftOf(a.id)).toBe('');
    handle.dispose();
  });
});

describe('a composer that stays on screen while the session changes (the project column, the phone)', () => {
  it('shows each session’s own draft', () => {
    const props = {
      label: t('code.chats.composerLabel'),
      placeholder: t('code.chats.placeholder'),
      onSend: () => undefined,
      onStop: () => undefined,
      onCommand: () => false,
      running: false,
      disabled: false,
      options: null,
    };
    const services = createTestServices();
    const layout = createFakeLayoutController('expanded');
    const view = (draftKey: string) => (
      <TestProviders services={services} layout={layout}>
        <ComposerArea {...props} draftKey={draftKey} />
      </TestProviders>
    );
    const field = (): HTMLTextAreaElement =>
      screen.getByRole('textbox', { name: new RegExp(t('code.chats.composerLabel')) });
    const { rerender } = render(view('session-a'));
    fireEvent.change(field(), { target: { value: 'for A' } });
    rerender(view('session-b'));
    expect(field()).toHaveValue('');
    fireEvent.change(field(), { target: { value: 'for B' } });
    rerender(view('session-a'));
    expect(field()).toHaveValue('for A');
    rerender(view('session-b'));
    expect(field()).toHaveValue('for B');
  });
});

describe('the Chat tab’s composer writes to the same draft store', () => {
  it('a conversation’s words survive a hop to another and a reload, beside a Code chat’s draft', () => {
    const storage = createSafeStorage(() => null);
    const ui = createChatUiStore(storage);
    setDraft('session-a', 'a Code chat’s words');
    const textAreaRef = createRef<HTMLTextAreaElement>();
    const actionRef = createRef<HTMLButtonElement>();
    const services = createTestServices();
    const view = (draftKey: string) => (
      <TestProviders services={services}>
        <Composer
          draftKey={draftKey}
          store={ui.store}
          canSend
          touch={false}
          sendOnEnter
          onSend={() => true}
          textAreaRef={textAreaRef}
          actionRef={actionRef}
        />
      </TestProviders>
    );
    const field = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: t('chat.composer.label') });
    const { rerender, unmount } = render(view('conv-1'));
    fireEvent.change(field(), { target: { value: 'half a question' } });
    rerender(view('conv-2'));
    expect(field()).toHaveValue('');
    rerender(view('conv-1'));
    expect(field()).toHaveValue('half a question');
    // One store: the Chat draft sits beside the Code chat's, neither shows in the other.
    expect(draftOf(chatDraftKey('conv-1'))).toBe('half a question');
    expect(draftOf('session-a')).toBe('a Code chat’s words');
    unmount();
    ui.dispose();

    // A reload: the device has it, and a new Chat store shows it in the composer.
    resetDrafts();
    const reloaded = createChatUiStore(storage);
    render(
      <TestProviders services={services}>
        <Composer
          draftKey="conv-1"
          store={reloaded.store}
          canSend
          touch={false}
          sendOnEnter
          onSend={vi.fn(() => true)}
          textAreaRef={textAreaRef}
          actionRef={actionRef}
        />
      </TestProviders>,
    );
    expect(field()).toHaveValue('half a question');
    // Sending clears it in the one store.
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(field()).toHaveValue('');
    expect(draftOf(chatDraftKey('conv-1'))).toBe('');
    expect(draftOf('session-a')).toBe('a Code chat’s words');
    reloaded.dispose();
  });
});

describe('the draft store on the device', () => {
  it('keeps the newest drafts, none older than 30 days, and reads garbage as none', () => {
    const map = new Map<string, string>();
    const storage = createSafeStorage(() => ({
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => void map.set(key, value),
      removeItem: (key) => void map.delete(key),
    }));
    const now = Date.now();
    const old = Object.fromEntries([['stale', { text: 'from long ago', at: now - MAX_AGE_MS - 1000 }]]);
    const many = Object.fromEntries(
      Array.from({ length: MAX_DRAFTS + 5 }, (_, i) => [`s${String(i)}`, { text: `draft ${String(i)}`, at: now - i }]),
    );
    map.set(STORAGE_KEYS.agentDrafts, JSON.stringify({ v: 1, data: { ...old, ...many } }));
    resetDrafts(storage);
    expect(draftOf('stale')).toBe('');
    expect(draftOf('s0')).toBe('draft 0');
    expect(draftOf(`s${String(MAX_DRAFTS - 1)}`)).toBe(`draft ${String(MAX_DRAFTS - 1)}`);
    expect(draftOf(`s${String(MAX_DRAFTS)}`)).toBe('');

    setDraft('fresh', 'just typed');
    flushDrafts();
    const stored = JSON.parse(map.get(STORAGE_KEYS.agentDrafts) ?? '{}') as { data: Record<string, unknown> };
    expect(Object.keys(stored.data)).toHaveLength(MAX_DRAFTS);
    expect(Object.keys(stored.data)).toContain('fresh');

    map.set(STORAGE_KEYS.agentDrafts, '{oops');
    resetDrafts(storage);
    expect(draftOf('fresh')).toBe('');
  });
});
