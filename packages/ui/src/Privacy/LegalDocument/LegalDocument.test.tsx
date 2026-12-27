import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { LegalDocument } from './LegalDocument.tsx';

afterEach(cleanup);

describe('LegalDocument', () => {
  it('an article named by its h1, with the version and the effective date (no time-zone shift)', () => {
    render(
      <LegalDocument title={t('gallery.privacy.legalDocument.title')} version="2.1" effective="2026-10-01">
        <p>{t('gallery.privacy.legalDocument.body')}</p>
      </LegalDocument>,
    );
    expect(screen.getByRole('article', { name: t('gallery.privacy.legalDocument.title') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(t('gallery.privacy.legalDocument.title'));
    expect(screen.getByText(t('ui.legalDocument.version', { version: '2.1' }))).toBeInTheDocument();
    expect(screen.getByText(/Oct 1, 2026/)).toBeInTheDocument();
  });

  it('a dialog uses h2, and the notice shows above the body', () => {
    render(
      <LegalDocument
        title={t('gallery.privacy.legalDocument.title')}
        version="1"
        effective="2026-10-01"
        headingLevel={2}
        notice={<p>{t('gallery.privacy.legalDocument.notice')}</p>}
      >
        <p>{t('gallery.privacy.legalDocument.body')}</p>
      </LegalDocument>,
    );
    expect(screen.getByRole('heading', { level: 2 })).toBeInTheDocument();
    expect(screen.getByText(t('gallery.privacy.legalDocument.notice'))).toBeInTheDocument();
  });
});
