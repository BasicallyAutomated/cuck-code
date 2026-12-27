import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { QuotedMessage } from '../QuotedMessage/QuotedMessage.tsx';
import { ReplyPreview } from './ReplyPreview.tsx';

afterEach(cleanup);

const robin = t('gallery.chatKit.people.robin');
const excerpt = t('gallery.chatKit.messages.longQuote');

describe('ReplyPreview', () => {
  it('says who the reply is to, shows the quote and cancels by keyboard', async () => {
    const onCancel = vi.fn();
    render(<ReplyPreview author={robin} excerpt={excerpt} onCancel={onCancel} />);
    expect(screen.getByText(t('ui.chat.reply.replyingTo', { name: robin }))).toBeInTheDocument();
    expect(screen.getByText(excerpt)).toBeInTheDocument();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: t('ui.chat.reply.cancel') })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onCancel).toHaveBeenCalledOnce();
  });
});

describe('QuotedMessage', () => {
  it('is plain text without a jump target', () => {
    render(<QuotedMessage author={robin} excerpt={excerpt} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(excerpt)).toBeInTheDocument();
  });

  it('is a button named by the quote and described by where it goes', async () => {
    const onJump = vi.fn();
    render(<QuotedMessage author={robin} excerpt={excerpt} onJump={onJump} />);
    const button = screen.getByRole('button', { name: `${robin}${excerpt}` });
    expect(button).toHaveAccessibleDescription(t('ui.chat.quote.jump'));
    button.focus();
    await userEvent.keyboard(' ');
    expect(onJump).toHaveBeenCalledOnce();
  });
});
