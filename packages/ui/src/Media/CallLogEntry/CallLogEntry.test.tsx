import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { CallLogEntry } from './CallLogEntry.tsx';

afterEach(cleanup);

describe('CallLogEntry', () => {
  it('says the kind and the length of a completed call', () => {
    render(<CallLogEntry media="video" outcome="completed" direction="outgoing" durationMs={252_000} />);
    expect(
      screen.getByText(t('ui.call.log.withLength', { kind: t('ui.call.log.video'), length: '4:12' })),
    ).toBeInTheDocument();
  });

  it('a missed incoming call is marked, with its action', async () => {
    const onPress = vi.fn();
    const { container } = render(
      <CallLogEntry
        media="audio"
        outcome="missed"
        direction="incoming"
        action={{ label: t('gallery.calls.callLogEntry.callBack'), onPress }}
      />,
    );
    expect(screen.getByText(t('ui.call.log.missedAudio'))).toBeInTheDocument();
    expect(container.querySelector('[data-outcome="missed"]')).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: t('gallery.calls.callLogEntry.callBack') }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('declined, cancelled and ongoing read as such', () => {
    const { rerender } = render(<CallLogEntry media="video" outcome="declined" direction="outgoing" />);
    expect(screen.getByText(t('ui.call.log.declinedVideo'))).toBeInTheDocument();
    rerender(<CallLogEntry media="audio" outcome="cancelled" direction="outgoing" />);
    expect(screen.getByText(t('ui.call.log.cancelledAudio'))).toBeInTheDocument();
    rerender(<CallLogEntry media="audio" outcome="ongoing" direction="incoming" />);
    expect(screen.getByText(t('ui.call.log.ongoing'))).toBeInTheDocument();
  });
});
