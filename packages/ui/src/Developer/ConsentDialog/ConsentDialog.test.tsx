import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ConsentSubject } from '../../types.ts';
import { ConsentDialog } from './ConsentDialog.tsx';

afterEach(cleanup);

const SUBJECT: ConsentSubject = { name: 'Ticket desk', publisher: 'Ticket Desk Inc.', verified: true, icon: 'message' };

describe('ConsentDialog', () => {
  it('a dialog asking "Allow {name}?", with focus on Cancel; Allow allows, Cancel closes', async () => {
    const onAllow = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<ConsentDialog open onClose={onClose} onAllow={onAllow} subject={SUBJECT} groups={[]} />);
    const dialog = await screen.findByRole('dialog', { name: t('ui.consentDialog.title', { name: 'Ticket desk' }) });
    expect(dialog).toBeVisible();
    expect(screen.getByRole('button', { name: t('ui.consentDialog.cancel') })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: t('ui.consentDialog.allow') }));
    expect(onAllow).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: t('ui.consentDialog.cancel') }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('while pending, Cancel and Escape do nothing; a refusal shows above the buttons', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <ConsentDialog
        open
        pending
        onClose={onClose}
        onAllow={vi.fn()}
        subject={SUBJECT}
        groups={[]}
        allowLabel={t('gallery.developers.consentDialog.open')}
        error={t('errors.code.validation')}
      />,
    );
    await screen.findByRole('dialog');
    expect(screen.getByRole('button', { name: t('ui.consentDialog.cancel') })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(t('errors.code.validation'))).toBeVisible();
  });
});
