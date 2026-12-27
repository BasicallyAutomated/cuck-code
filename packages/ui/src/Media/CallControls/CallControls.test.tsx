import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { CallControlSpec } from '../../types.ts';
import { CallControls } from './CallControls.tsx';

afterEach(cleanup);

describe('CallControls', () => {
  it('is a toolbar built from the list: toggles pressed, leave callable, arrows rove', async () => {
    const leave = vi.fn();
    const controls: CallControlSpec[] = [
      { id: 'mute', icon: 'micOff', label: t('gallery.calls.callControls.mute'), pressed: true, onPress: vi.fn() },
      { id: 'camera', icon: 'video', label: t('gallery.calls.callControls.camera'), pressed: false, onPress: vi.fn() },
      { id: 'leave', icon: 'callEnd', label: t('gallery.calls.callControls.leave'), tone: 'danger', onPress: leave },
    ];
    render(<CallControls label={t('gallery.calls.callControls.label')} controls={controls} />);
    expect(screen.getByRole('toolbar', { name: t('gallery.calls.callControls.label') })).toBeInTheDocument();
    const mute = screen.getByRole('button', { name: t('gallery.calls.callControls.mute') });
    expect(mute).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: t('gallery.calls.callControls.camera') })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await userEvent.click(screen.getByRole('button', { name: t('gallery.calls.callControls.leave') }));
    expect(leave).toHaveBeenCalledTimes(1);
    mute.focus();
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('button', { name: t('gallery.calls.callControls.leave') })).toHaveFocus();
  });
});
