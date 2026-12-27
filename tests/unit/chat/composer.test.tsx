/** Composer keyboard semantics: Enter vs Shift+Enter, IME composition, touch, and the drafts. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { draftOf, flushDrafts, resetDrafts } from '../../../src/app/chat-surface/composer/drafts.ts';
import { t } from '../../../src/copy/index.ts';
import { Composer } from '../../../src/features/chat/composer/Composer.tsx';
import { NewChatComposer } from '../../../src/features/chat/composer/NewChatComposer.tsx';
import { chatDraftKey, createChatUiStore, type ChatUiStoreHandle } from '../../../src/features/chat/state/ui-store.ts';
import { createSafeStorage } from '../../../src/lib/storage.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

// The plain composer field's keys (the rich composer, chat.richComposer, has its own tests).
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { richComposer: false } }),
);

const handles: ChatUiStoreHandle[] = [];
// Drafts live in the one draft store (device storage): every test starts with none.
beforeEach(() => {
  localStorage.clear();
  resetDrafts();
});
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: createSafeStorage(() => ({
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => {
        map.set(key, value);
      },
      removeItem: (key) => {
        map.delete(key);
      },
    })),
  };
}

interface Options {
  readonly touch?: boolean;
  readonly sendOnEnter?: boolean;
}

function setup(options: Options = {}) {
  const { storage } = memoryStorage();
  const handle = createChatUiStore(storage);
  handles.push(handle);
  const onSend = vi.fn((_text: string) => true);
  const textAreaRef = createRef<HTMLTextAreaElement>();
  const actionRef = createRef<HTMLButtonElement>();
  function Harness() {
    return (
      <Composer
        draftKey="c1"
        store={handle.store}
        canSend
        touch={options.touch ?? false}
        sendOnEnter={options.sendOnEnter ?? true}
        onSend={(text) => {
          onSend(text);
          return true;
        }}
        textAreaRef={textAreaRef}
        actionRef={actionRef}
      />
    );
  }
  render(
    <TestProviders services={createTestServices()}>
      <Harness />
    </TestProviders>,
  );
  const field = screen.getByRole('textbox', { name: t('chat.composer.label') });
  return { handle, onSend, field, textAreaRef, actionRef };
}

describe('Composer', () => {
  it('Enter sends and clears the draft; Shift+Enter does not send', () => {
    const { field, onSend, handle } = setup();
    fireEvent.change(field, { target: { value: 'Hello' } });
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith('Hello');
    expect(handle.store.getState().drafts['c1']).toBeUndefined();
  });

  it('never sends on a key that belongs to an input method', () => {
    const { field, onSend } = setup();
    fireEvent.change(field, { target: { value: '日本' } });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
    fireEvent.compositionStart(field);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('on touch devices Enter is a newline and the button sends', () => {
    const { field, onSend } = setup({ touch: true });
    expect(field).toHaveAttribute('enterkeyhint', 'enter');
    fireEvent.change(field, { target: { value: 'Hello' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') }));
    expect(onSend).toHaveBeenCalledWith('Hello');
  });

  it('with "Send on Enter" off, Enter is a newline on desktop too', () => {
    const { field, onSend } = setup({ sendOnEnter: false });
    fireEvent.change(field, { target: { value: 'Hello' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('keeps drafts per conversation in the one draft store, and takes in the ones stored before it', () => {
    const { map, storage } = memoryStorage();
    const handle = createChatUiStore(storage);
    handles.push(handle);
    handle.store.getState().setDraft('c1', 'unsent');
    expect(handle.store.getState().drafts).toEqual({ c1: 'unsent' });
    handle.flush();
    // Written to the device by the one store, as every composer's draft is; a reload reads it back.
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.agentDrafts) ?? '{}')).toMatchObject({
      data: { [chatDraftKey('c1')]: { text: 'unsent' } },
    });
    resetDrafts();
    const restored = createChatUiStore(storage);
    handles.push(restored);
    expect(restored.store.getState().drafts).toEqual({ c1: 'unsent' });
    expect(map.size).toBe(0);
    // Drafts stored by the earlier slice (STORAGE_KEYS.drafts) carry over once, never over a newer one, and the old
    // key goes; a corrupt value reads as "no drafts".
    map.set(STORAGE_KEYS.drafts, JSON.stringify({ v: 1, data: { c1: 'older', c2: 'from before' } }));
    const migrated = createChatUiStore(storage);
    handles.push(migrated);
    expect(migrated.store.getState().drafts).toEqual({ c1: 'unsent', c2: 'from before' });
    expect(map.has(STORAGE_KEYS.drafts)).toBe(false);
    map.set(STORAGE_KEYS.drafts, '{oops');
    const corrupt = createChatUiStore(storage);
    handles.push(corrupt);
    expect(corrupt.store.getState().drafts).toEqual({ c1: 'unsent', c2: 'from before' });
    expect(map.has(STORAGE_KEYS.drafts)).toBe(false);
    // Clearing a draft clears it in the one store.
    corrupt.store.getState().setDraft('c2', '');
    flushDrafts();
    expect(draftOf(chatDraftKey('c2'))).toBe('');
    expect(corrupt.store.getState().drafts).toEqual({ c1: 'unsent' });
  });

  // Test update (one chat step 17, owner-approved): the composer no longer streams or edits an assistant chat (an open
  // one is the one chat's surface), so the Send/Stop swap and the mid-reply edit cases went; New chat keeps this line.
  // Test update (one chat 17b, owner-approved, plan): New chat's composer
  // is NewChatComposer itself (the Chat tab's Composer no longer hands non-messenger chats to it).
  it('New chat’s composer is the one chat composer: it sends, and "/" lists its commands', async () => {
    const { storage } = memoryStorage();
    const handle = createChatUiStore(storage);
    handles.push(handle);
    const onSend = vi.fn((_text: string) => true);
    render(
      <TestProviders services={createTestServices()}>
        <NewChatComposer
          store={handle.store}
          canSend
          touch={false}
          sendOnEnter
          onSend={onSend}
          textAreaRef={createRef<HTMLTextAreaElement>()}
          actionRef={createRef<HTMLButtonElement>()}
        />
      </TestProviders>,
    );
    // ChatComposer's line (one-chat step 10).
    expect(document.querySelector('[data-ui="agent-composer"]')).not.toBeNull();
    const field = screen.getByRole('textbox', { name: t('chat.composer.label') });
    expect(screen.queryByRole('button', { name: t('ui.chat.sendSlot.midTurnSend') })).toBeNull();
    fireEvent.change(field, { target: { value: 'first words' } });
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') }));
    expect(onSend).toHaveBeenCalledWith('first words', { attachments: [] });
    // "/" lists the commands it offers (its Stop at least), in the one list.
    fireEvent.change(field, { target: { value: '/' } });
    await waitFor(() => {
      expect(document.querySelector('[data-ui="suggestion-popup"]')).not.toBeNull();
    });
  });
});
