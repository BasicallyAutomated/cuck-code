import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../api/index.ts';
import { t } from '../../../copy/index.ts';
import { createTestServices, TestProviders } from '../../../../tests/unit/shell/harness.tsx';
import { ChatComposer, type ChatComposerProps } from './ChatComposer.tsx';

afterEach(cleanup);

const label = t('chat.composer.label');

function setup(props: Partial<ChatComposerProps> = {}) {
  const calls: string[] = [];
  // Every request the composer makes is named here (none is answered).
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'subscribe') return () => () => undefined;
      return () => {
        calls.push(String(property));
        return new Promise(() => undefined);
      };
    },
  });
  const onSend = vi.fn();
  render(
    <TestProviders services={createTestServices({ api })}>
      <ChatComposer
        label={label}
        placeholder={t('chat.composer.placeholder')}
        draftKey="chat-composer-test"
        onSend={onSend}
        onStop={vi.fn()}
        running={false}
        disabled={false}
        options={null}
        {...props}
      />
    </TestProviders>,
  );
  return { calls, onSend, field: screen.getByRole('textbox', { name: label }) };
}

describe('ChatComposer (one-chat step 9)', () => {
  it('without the attachments slot there is no Add menu, and typing fetches nothing of it', () => {
    const { calls, field } = setup();
    expect(screen.queryByRole('button', { name: t('chat.composer.add') })).toBeNull();
    fireEvent.change(field, { target: { value: 'hello' } });
    expect(calls.filter((call) => call !== 'getSettings')).toEqual([]);
  });

  it('a slot that has something to send lets an empty field send what it prepares', () => {
    const onSent = vi.fn();
    const { onSend } = setup({ prepare: { ready: true, run: (words) => `${words}[2 files]`, onSent } });
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') }));
    expect(onSend).toHaveBeenCalledWith('[2 files]');
    expect(onSent).toHaveBeenCalledOnce();
  });

  it('a slot can hold the send (files still uploading): nothing goes and the words stay', () => {
    const { onSend, field } = setup({ prepare: { ready: false, run: () => null, onSent: vi.fn() } });
    fireEvent.change(field, { target: { value: 'wait for it' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    expect(field).toHaveValue('wait for it');
  });

  it('an edit shows the chat’s own words for it, and Send hands the edited words over', () => {
    const onSaveEdit = vi.fn();
    const { field, onSend } = setup({
      editing: { messageId: 'm1', content: 'first words' },
      editingWords: {
        title: t('chat.composer.editing.title'),
        description: t('chat.composer.editing.description'),
        cancel: t('chat.composer.editing.cancel'),
      },
      onSaveEdit,
    });
    expect(screen.getByText(t('chat.composer.editing.description'))).toBeInTheDocument();
    expect(field).toHaveValue('first words');
    fireEvent.change(field, { target: { value: 'better words' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSaveEdit).toHaveBeenCalledWith('better words');
    expect(onSend).not.toHaveBeenCalled();
  });
});
