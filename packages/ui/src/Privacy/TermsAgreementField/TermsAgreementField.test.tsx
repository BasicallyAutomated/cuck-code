import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { TermsAgreementField } from './TermsAgreementField.tsx';

afterEach(cleanup);

const LINKS = [{ id: 'terms', label: t('gallery.privacy.legalLinks.terms'), to: '/legal/terms' }];

describe('TermsAgreementField', () => {
  it('an unticked, required checkbox; the links sit outside its label', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <TermsAgreementField
        label={t('gallery.privacy.termsAgreementField.label')}
        checked={false}
        onChange={onChange}
        links={LINKS}
      />,
    );
    const box = screen.getByRole('checkbox', { name: t('gallery.privacy.termsAgreementField.label') });
    expect(box).not.toBeChecked();
    expect(screen.getByRole('link', { name: t('gallery.privacy.legalLinks.terms') }).closest('label')).toBeNull();
    await user.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('shows its error', () => {
    render(
      <TermsAgreementField
        label={t('gallery.privacy.termsAgreementField.label')}
        checked={false}
        onChange={vi.fn()}
        links={LINKS}
        error={t('gallery.privacy.termsAgreementField.error')}
      />,
    );
    expect(screen.getByText(t('gallery.privacy.termsAgreementField.error'))).toBeInTheDocument();
  });
});
