import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { PushSoftAsk } from './PushSoftAsk.tsx';

afterEach(cleanup);

describe('PushSoftAsk', () => {
  it('the library’s words for push; Turn on calls back', async () => {
    const onAccept = vi.fn();
    render(<PushSoftAsk onAccept={onAccept} onDismiss={vi.fn()} />);
    expect(screen.getByRole('heading', { name: t('ui.reach.pushSoftAsk.title') })).toBeInTheDocument();
    expect(screen.getByText(t('ui.reach.pushSoftAsk.note'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.reach.pushSoftAsk.accept') }));
    expect(onAccept).toHaveBeenCalledOnce();
  });

  it('its own title when given; blocked explains instead of asking', () => {
    render(<PushSoftAsk onAccept={vi.fn()} onDismiss={vi.fn()} title={'Never miss a mention' as CopyText} blocked />);
    expect(screen.getByRole('heading', { name: 'Never miss a mention' })).toBeInTheDocument();
    expect(screen.getByText(t('ui.reach.pushSoftAsk.blocked'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ui.reach.pushSoftAsk.accept') })).toBeNull();
  });
});
