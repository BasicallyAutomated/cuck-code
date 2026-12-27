import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { SecretDialog } from './SecretDialog.tsx';

afterEach(cleanup);

describe('SecretDialog', () => {
  it('a dialog named by its title holding the secret; Done and Escape close it', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <SecretDialog
        open
        onClose={onClose}
        title={t('gallery.developers.secretDialog.title')}
        secrets={[{ id: 's', label: t('gallery.developers.secret.label'), value: 'cs_secret' }]}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: t('gallery.developers.secretDialog.title') });
    expect(within(dialog).getByRole('textbox', { name: t('gallery.developers.secret.label') })).toHaveValue(
      'cs_secret',
    );
    await user.click(screen.getByRole('button', { name: t('ui.secretDialog.done') }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
