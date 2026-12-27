import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from '../Announcer/Announcer.tsx';
import { resetAnnouncerForTests } from '../Announcer/store.ts';
import { ComposerAction } from './ComposerAction.tsx';

const sendLabel = t('gallery.composer.send');
const stopLabel = t('gallery.composer.stop');

beforeEach(resetAnnouncerForTests);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A composer stand-in: Send starts "streaming" (the button becomes Stop) synchronously, as the chat store does. */
function Live({ onSend, onStop }: { readonly onSend: () => void; readonly onStop: () => void }) {
  const [streaming, setStreaming] = useState(false);
  return (
    <ComposerAction
      mode={streaming ? 'stop' : 'send'}
      sendLabel={sendLabel}
      stopLabel={stopLabel}
      onSend={() => {
        onSend();
        setStreaming(true);
      }}
      onStop={() => {
        onStop();
        setStreaming(false);
      }}
    />
  );
}

/** Pins performance.now() (the swap guard's clock) to a settable value. */
function controlClock() {
  const clock = { now: 10_000 };
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
  return clock;
}

function renderAction(mode: 'send' | 'stop', handlers = { onSend: vi.fn(), onStop: vi.fn() }, disabled = false) {
  return (
    <>
      <AnnouncerRegion />
      <ComposerAction
        mode={mode}
        sendLabel={sendLabel}
        stopLabel={stopLabel}
        sendShortcut="Enter"
        stopShortcut="Escape"
        disabled={disabled}
        {...handlers}
      />
    </>
  );
}

describe('ComposerAction', () => {
  it('is ONE element across the send/stop swap and keeps focus', async () => {
    const user = userEvent.setup();
    const handlers = { onSend: vi.fn(), onStop: vi.fn() };
    const { rerender } = render(renderAction('send', handlers));
    const button = screen.getByRole('button', { name: sendLabel });
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Enter');
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(handlers.onSend).toHaveBeenCalledTimes(1);

    rerender(renderAction('stop', handlers));
    const stop = screen.getByRole('button', { name: stopLabel });
    expect(stop).toBe(button);
    expect(stop).toHaveFocus();
    expect(stop).toHaveAttribute('aria-keyshortcuts', 'Escape');
    await user.keyboard('{Enter}');
    expect(handlers.onStop).toHaveBeenCalledTimes(1);

    rerender(renderAction('send', handlers));
    expect(screen.getByRole('button', { name: sendLabel })).toBe(button);
    expect(button).toHaveFocus();
  });

  it('announces the new name only when the swap happens under focus', async () => {
    const user = userEvent.setup();
    const { rerender } = render(renderAction('send'));
    const status = screen.getByRole('status');
    rerender(renderAction('stop'));
    expect(status).toBeEmptyDOMElement();

    await user.tab();
    rerender(renderAction('send'));
    expect(status).toHaveTextContent(sendLabel);
  });

  it('stays focusable while disabled so focus never drops to <body>', async () => {
    const user = userEvent.setup();
    const handlers = { onSend: vi.fn(), onStop: vi.fn() };
    const { rerender } = render(renderAction('send', handlers));
    await user.tab();
    const button = screen.getByRole('button', { name: sendLabel });
    rerender(renderAction('send', handlers, true));
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Enter}');
    expect(handlers.onSend).not.toHaveBeenCalled();
  });

  it('a double-click on Send sends once and never stops the message it just sent', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onStop = vi.fn();
    render(<Live onSend={onSend} onStop={onStop} />);
    const button = screen.getByRole('button', { name: sendLabel });
    await user.dblClick(button);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onStop).not.toHaveBeenCalled();
    expect(button).toHaveAccessibleName(stopLabel);
  });

  it('drops the rest of a click sequence begun in the other mode, however slow', () => {
    const clock = controlClock();
    const onSend = vi.fn();
    const onStop = vi.fn();
    render(<Live onSend={onSend} onStop={onStop} />);
    const button = screen.getByRole('button', { name: sendLabel });

    fireEvent.click(button, { detail: 1 });
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(button).toHaveAccessibleName(stopLabel);
    // The second and third clicks of the same gesture, long after the swap: they began on Send.
    clock.now += 2_000;
    fireEvent.click(button, { detail: 2 });
    fireEvent.click(button, { detail: 3 });
    expect(onStop).not.toHaveBeenCalled();
    // A new gesture acts on the mode shown.
    fireEvent.click(button, { detail: 1 });
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(button).toHaveAccessibleName(sendLabel);
  });

  it('drops a pointer click just after a swap its own pointer activation caused (a double-tap)', () => {
    const clock = controlClock();
    const onSend = vi.fn();
    const onStop = vi.fn();
    render(<Live onSend={onSend} onStop={onStop} />);
    const button = screen.getByRole('button', { name: sendLabel });

    // Engines may report each tap of a double-tap as a single click (detail 1).
    fireEvent.click(button, { detail: 1 });
    clock.now += 200;
    fireEvent.click(button, { detail: 1 });
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onStop).not.toHaveBeenCalled();

    // Once the guard has passed, a tap acts on the mode shown — and guards its own swap in turn.
    clock.now += 400;
    fireEvent.click(button, { detail: 1 });
    expect(onStop).toHaveBeenCalledTimes(1);
    clock.now += 100;
    fireEvent.click(button, { detail: 1 });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('a swap the button did not cause (Send from the field, a reply ending) holds back no click', () => {
    const clock = controlClock();
    const handlers = { onSend: vi.fn(), onStop: vi.fn() };
    const { rerender } = render(renderAction('send', handlers));
    const button = screen.getByRole('button', { name: sendLabel });
    // Streaming starts from the composer's Enter: the very next click is a deliberate Stop.
    rerender(renderAction('stop', handlers));
    fireEvent.click(button, { detail: 1 });
    expect(handlers.onStop).toHaveBeenCalledTimes(1);
    // Later, another reply streams and ends on its own: the very next click is a deliberate Send.
    clock.now += 5_000;
    rerender(renderAction('send', handlers));
    rerender(renderAction('stop', handlers));
    clock.now += 3_000;
    rerender(renderAction('send', handlers));
    fireEvent.click(button, { detail: 1 });
    expect(handlers.onSend).toHaveBeenCalledTimes(1);
  });

  it('keyboard activation is never delayed by the swap guard', async () => {
    controlClock();
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onStop = vi.fn();
    render(<Live onSend={onSend} onStop={onStop} />);
    await user.tab();
    const button = screen.getByRole('button', { name: sendLabel });
    await user.keyboard('{Enter}');
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(button).toHaveAccessibleName(stopLabel);
    // Same instant as the swap: Enter (a click with detail 0) still stops.
    await user.keyboard('{Enter}');
    expect(onStop).toHaveBeenCalledTimes(1);
    fireEvent.click(button, { detail: 0 });
    expect(onSend).toHaveBeenCalledTimes(2);
  });
});
