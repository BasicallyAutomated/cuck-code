import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { IncomingCall } from './IncomingCall.tsx';

afterEach(cleanup);

const SAM = { id: 'sam', name: t('gallery.calls.callTile.sam') };

describe('IncomingCall', () => {
  it('rings as an alert dialog with focus on Accept; the answers call back', async () => {
    const onAccept = vi.fn();
    const onAcceptAudio = vi.fn();
    const onDecline = vi.fn();
    render(
      <IncomingCall
        open
        title={SAM.name}
        people={[SAM]}
        media="video"
        onAccept={onAccept}
        onAcceptAudio={onAcceptAudio}
        onDecline={onDecline}
      />,
    );
    expect(screen.getByRole('alertdialog', { name: t('ui.call.incomingVideo') })).toBeInTheDocument();
    const accept = screen.getByRole('button', { name: t('ui.call.accept') });
    await waitFor(() => {
      expect(accept).toHaveFocus();
    });
    await userEvent.click(screen.getByRole('button', { name: t('ui.call.acceptAudio') }));
    expect(onAcceptAudio).toHaveBeenCalledTimes(1);
    await userEvent.click(accept);
    expect(onAccept).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: t('ui.call.decline') }));
    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  it('an audio call has no "without video" answer; Escape declines', async () => {
    const onDecline = vi.fn();
    render(
      <IncomingCall open title={SAM.name} people={[SAM]} media="audio" onAccept={vi.fn()} onDecline={onDecline} />,
    );
    expect(screen.getByRole('alertdialog', { name: t('ui.call.incomingAudio') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ui.call.acceptAudio') })).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(onDecline).toHaveBeenCalled();
  });
});
