import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { HelpButton } from './HelpButton.tsx';

afterEach(cleanup);

describe('HelpButton', () => {
  it('is a button named by its label that opens help', async () => {
    const onClick = vi.fn();
    render(<HelpButton label={t('gallery.help.helpButton.label')} onClick={onClick} aria-haspopup="dialog" />);
    const button = screen.getByRole('button', { name: t('gallery.help.helpButton.label') });
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button).not.toHaveAttribute('aria-describedby');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('wears a dot while there is news, and is described by it', () => {
    render(<HelpButton label={t('gallery.help.helpButton.label')} unread={t('gallery.help.helpButton.unread')} />);
    const button = screen.getByRole('button', { name: t('gallery.help.helpButton.label') });
    expect(button).toHaveAccessibleDescription(t('gallery.help.helpButton.unread'));
    expect(document.querySelector('[data-ui="unread-dot"]')).not.toBeNull();
  });
});
