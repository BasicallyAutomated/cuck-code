import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ComposerSendSlot } from './ComposerSendSlot.tsx';

afterEach(cleanup);

const send = t('ui.chat.sendSlot.send');
const stop = t('ui.chat.sendSlot.stop');

function slot(props: { running: boolean; midTurn?: boolean; canSend?: boolean; enterSends?: boolean }) {
  const handlers = { onSend: vi.fn(), onStop: vi.fn() };
  const view = (next: typeof props) => (
    <ComposerSendSlot
      running={next.running}
      {...(next.midTurn === undefined ? {} : { midTurn: next.midTurn })}
      canSend={next.canSend ?? true}
      {...(next.enterSends === undefined ? {} : { enterSends: next.enterSends })}
      sendLabel={send}
      stopLabel={stop}
      {...handlers}
    />
  );
  const { rerender, container } = render(view(props));
  return {
    ...handlers,
    container,
    rerender: (next: typeof props) => {
      rerender(view(next));
    },
  };
}

describe('ComposerSendSlot', () => {
  it('idle: the one Send, which becomes Stop in place while a reply runs', () => {
    const { onSend, onStop, container, rerender } = slot({ running: false, midTurn: true });
    const action = screen.getByRole('button', { name: send });
    fireEvent.click(action);
    expect(onSend).toHaveBeenCalledTimes(1);
    rerender({ running: true });
    expect(screen.getByRole('button', { name: stop })).toBe(action);
    fireEvent.click(action);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('[data-ui="composer-action"]')).toHaveLength(1);
  });

  it('while a reply runs in a chat that takes messages mid-turn: Send now before Stop, one composer action', () => {
    const { onSend, container } = slot({ running: true, midTurn: true });
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      t('ui.chat.sendSlot.midTurnSend'),
      stop,
    ]);
    // Only Stop is the round accent action; Send now is the secondary one beside it.
    expect(container.querySelectorAll('[data-ui="composer-action"]')).toHaveLength(1);
    expect(buttons[0]).toHaveAttribute('aria-keyshortcuts', 'Enter');
    fireEvent.click(screen.getByRole('button', { name: t('ui.chat.sendSlot.midTurnSend') }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('Send now waits for something to send, focusable all the while; without midTurn it is not there', () => {
    const { onSend, rerender } = slot({ running: true, midTurn: true, canSend: false, enterSends: false });
    const now = screen.getByRole('button', { name: t('ui.chat.sendSlot.midTurnSend') });
    expect(now).toHaveAttribute('aria-disabled', 'true');
    expect(now).not.toHaveAttribute('aria-keyshortcuts');
    fireEvent.click(now);
    expect(onSend).not.toHaveBeenCalled();
    rerender({ running: true });
    expect(screen.queryByRole('button', { name: t('ui.chat.sendSlot.midTurnSend') })).toBeNull();
  });
});
