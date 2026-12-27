/**
 * One keyboard for every chat (one-chat step 6, owner decision D5), in a Code-tab chat's composer: on touch Enter is a
 * newline and the Send button sends (it always sent before, `enterkeyhint="send"` even on a phone); Escape stops a
 * running reply from anywhere in the chat, a message's actions in the transcript too (before: only from the field),
 * never from outside the chat, and never another chat's.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '@cuckcode/ui';
import { ComposerMenu } from '@cuckcode/chat-ui';
import { t } from '../../../../src/copy/index.ts';
import { createShortcutRegistry } from '../../../../src/lib/keyboard.ts';
import { ComposerArea } from '../../../../src/features/code/views/ComposerArea.tsx';
import { createFakePlatform, createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(cleanup);

const label = t('code.chats.composerLabel');

function composer(draftKey: string, running: boolean, onStop: () => void, onSend = vi.fn(), options: ReactNode = null) {
  return (
    <ComposerArea
      label={label}
      placeholder={t('code.chats.placeholder')}
      draftKey={draftKey}
      onSend={onSend}
      onStop={onStop}
      onCommand={() => false}
      running={running}
      disabled={false}
      options={options}
    />
  );
}

/** A chat as the desk lays it out: its transcript (with a message's action) above its composer. */
function Chat({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <section aria-label={name}>
      <div data-ui="agent-transcript">
        <Button size="sm" variant="ghost" onClick={() => undefined}>
          {t('code.agent.editing.cancel')}
        </Button>
      </div>
      {children}
    </section>
  );
}

function renderWith(children: ReactNode, touch = false) {
  const services = createTestServices(
    touch ? { platform: createFakePlatform({ formFactor: 'mobile', finePointer: false }) } : {},
  );
  const shortcuts = createShortcutRegistry({ runtime: services.platform.kind, os: services.platform.os });
  const detach = shortcuts.attach(document);
  const view = render(children, {
    wrapper: ({ children: inner }: { readonly children: ReactNode }) => (
      <TestProviders services={services} shortcuts={shortcuts}>
        {inner}
      </TestProviders>
    ),
  });
  return { ...view, detach };
}

describe('a Code chat’s composer keyboard', () => {
  it('on touch, Enter is a newline and the Send button sends', () => {
    const onSend = vi.fn();
    const { detach } = renderWith(composer('k-touch', false, vi.fn(), onSend), true);
    const field = screen.getByRole('textbox', { name: new RegExp(label) });
    expect(field).toHaveAttribute('enterkeyhint', 'enter');
    fireEvent.change(field, { target: { value: 'a thought' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.send') }));
    expect(onSend).toHaveBeenCalledWith('a thought');
    detach();
  });

  it('on a desktop, Enter sends', () => {
    const onSend = vi.fn();
    const { detach } = renderWith(composer('k-desk', false, vi.fn(), onSend));
    const field = screen.getByRole('textbox', { name: new RegExp(label) });
    expect(field).toHaveAttribute('enterkeyhint', 'send');
    fireEvent.change(field, { target: { value: 'a thought' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith('a thought');
    detach();
  });

  it('Ctrl + . opens the options menu the host put in the composer', async () => {
    const menu = (
      <ComposerMenu
        sections={[
          [{ id: 'tests', kind: 'switch', label: t('code.chats.placeholder'), checked: false, onChange: vi.fn() }],
        ]}
      />
    );
    const { detach } = renderWith(composer('k-menu', false, vi.fn(), vi.fn(), menu));
    expect(document.querySelector('[data-ui="composer-menu"]')).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox', { name: new RegExp(label) }), {
      key: '.',
      code: 'Period',
      ctrlKey: true,
    });
    await waitFor(() => {
      expect(document.querySelector('[data-ui="composer-menu"]')).not.toBeNull();
    });
    detach();
  });

  it('Escape stops the reply from anywhere in its chat, only while it runs, and never the other chat’s', () => {
    const stopA = vi.fn();
    const stopB = vi.fn();
    const outside = (
      <Button size="sm" variant="ghost" onClick={() => undefined}>
        {t('code.chats.placeholder')}
      </Button>
    );
    const page = (aRuns: boolean) => (
      <>
        {outside}
        <Chat name="A">{composer('k-a', aRuns, stopA)}</Chat>
        <Chat name="B">{composer('k-b', false, stopB)}</Chat>
      </>
    );
    const { detach, rerender } = renderWith(page(true));
    const [inA, inB] = screen.getAllByRole('button', { name: t('code.agent.editing.cancel') });
    // From a message's action in A's transcript: A stops.
    inA?.focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(stopA).toHaveBeenCalledTimes(1);
    // From B (nothing runs there) and from outside both chats: nothing stops.
    inB?.focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    screen.getByRole('button', { name: t('code.chats.placeholder') }).focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(stopA).toHaveBeenCalledTimes(1);
    expect(stopB).not.toHaveBeenCalled();
    // Once A's reply ended, Escape there does nothing either.
    rerender(page(false));
    screen.getAllByRole('button', { name: t('code.agent.editing.cancel') })[0]?.focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(stopA).toHaveBeenCalledTimes(1);
    detach();
  });
});
