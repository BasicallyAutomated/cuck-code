import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PushToTalkButton } from './PushToTalkButton.tsx';

afterEach(cleanup);

const LABEL = t('gallery.voiceMode.pushToTalkButton.label');
const ACTIVE = t('gallery.voiceMode.pushToTalkButton.activeLabel');

describe('PushToTalkButton', () => {
  it('holding Space starts once (repeats ignored) and releasing ends it', () => {
    const onPressStart = vi.fn();
    const onPressEnd = vi.fn();
    render(<PushToTalkButton label={LABEL} active={false} onPressStart={onPressStart} onPressEnd={onPressEnd} />);
    const button = screen.getByRole('button', { name: LABEL });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.keyDown(button, { key: ' ', repeat: true });
    expect(onPressStart).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(button, { key: ' ' });
    expect(onPressEnd).toHaveBeenCalledWith(false);
  });

  it('the pointer holds it; a cancelled pointer ends it as cancelled', () => {
    const onPressStart = vi.fn();
    const onPressEnd = vi.fn();
    render(<PushToTalkButton label={LABEL} active={false} onPressStart={onPressStart} onPressEnd={onPressEnd} />);
    const button = screen.getByRole('button', { name: LABEL });
    button.setPointerCapture = vi.fn();
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    expect(onPressStart).toHaveBeenCalledTimes(1);
    fireEvent.pointerCancel(button, { pointerId: 1 });
    expect(onPressEnd).toHaveBeenCalledWith(true);
  });

  it('while active it is pressed and named by its active label', () => {
    render(<PushToTalkButton label={LABEL} activeLabel={ACTIVE} active onPressStart={vi.fn()} onPressEnd={vi.fn()} />);
    expect(screen.getByRole('button', { name: ACTIVE })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does nothing while disabled', () => {
    const onPressStart = vi.fn();
    render(<PushToTalkButton label={LABEL} active={false} disabled onPressStart={onPressStart} onPressEnd={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole('button', { name: LABEL }), { key: 'Enter' });
    expect(onPressStart).not.toHaveBeenCalled();
  });
});
