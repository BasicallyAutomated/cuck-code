import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { BlurredContent } from './BlurredContent.tsx';

afterEach(cleanup);

const TEXT = () => t('gallery.moderation.samples.replyText');

describe('BlurredContent', () => {
  it('hides the content from assistive technology and focus until shown, then offers Hide again', async () => {
    const user = userEvent.setup();
    render(
      <BlurredContent notice={t('gallery.moderation.blurredContent.notice')}>
        <p>{TEXT()}</p>
      </BlurredContent>,
    );
    // In the DOM (laid out under the blur) but inert and hidden from the accessibility tree.
    const hidden = screen.getByText(TEXT()).parentElement;
    expect(hidden).toHaveAttribute('aria-hidden', 'true');
    expect(hidden).toHaveAttribute('inert');
    expect(screen.queryByText(TEXT(), { ignore: '[aria-hidden="true"] *' })).toBeNull();

    await user.click(screen.getByRole('button', { name: t('ui.safety.reveal') }));
    expect(screen.getByText(TEXT()).parentElement).not.toHaveAttribute('aria-hidden');
    const hide = screen.getByRole('button', { name: t('ui.safety.hide') });
    expect(hide).toHaveFocus();
    await user.click(hide);
    expect(screen.getByRole('button', { name: t('ui.safety.reveal') })).toHaveFocus();
  });

  it('controlled: reports the change and follows `revealed`; carries extra actions', async () => {
    const change = vi.fn();
    const report = vi.fn();
    render(
      <BlurredContent
        notice={t('gallery.moderation.blurredContent.notice')}
        revealed={false}
        onRevealedChange={change}
        actions={[{ id: 'report', label: t('gallery.moderation.samples.report'), onSelect: report }]}
      >
        <p>{TEXT()}</p>
      </BlurredContent>,
    );
    await userEvent.click(screen.getByRole('button', { name: t('ui.safety.reveal') }));
    expect(change).toHaveBeenCalledWith(true);
    expect(screen.getByRole('button', { name: t('ui.safety.reveal') })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('gallery.moderation.samples.report') }));
    expect(report).toHaveBeenCalledOnce();
  });
});
