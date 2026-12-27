import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { SecretReveal } from './SecretReveal.tsx';

afterEach(cleanup);

describe('SecretReveal', () => {
  it('warns that the secrets are shown once, then shows each, then the details', () => {
    render(
      <SecretReveal
        secrets={[
          { id: 'a', label: t('gallery.developers.secret.label'), value: 'key_live_a' },
          { id: 'b', label: t('gallery.developers.secretDialog.clientId'), value: 'cs_b' },
        ]}
      >
        <p>{t('gallery.developers.secretDialog.description')}</p>
      </SecretReveal>,
    );
    expect(screen.getByText(t('ui.secretReveal.title'))).toBeVisible();
    expect(screen.getByText(t('ui.secretReveal.warning'))).toBeVisible();
    expect(screen.getByRole('textbox', { name: t('gallery.developers.secret.label') })).toHaveValue('key_live_a');
    expect(screen.getByRole('textbox', { name: t('gallery.developers.secretDialog.clientId') })).toHaveValue('cs_b');
    expect(screen.getByText(t('gallery.developers.secretDialog.description'))).toBeVisible();
  });

  it('takes its own warning', () => {
    render(<SecretReveal secrets={[]} warning={t('gallery.developers.secret.description')} />);
    expect(screen.getByText(t('gallery.developers.secret.description'))).toBeVisible();
    expect(screen.queryByText(t('ui.secretReveal.warning'))).toBeNull();
  });
});
