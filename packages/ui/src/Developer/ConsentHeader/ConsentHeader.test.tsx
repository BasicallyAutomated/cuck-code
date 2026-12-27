import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ConsentSubject } from '../../types.ts';
import { ConsentHeader } from './ConsentHeader.tsx';

afterEach(cleanup);

const SUBJECT: ConsentSubject = {
  name: 'Ticket desk',
  publisher: 'Ticket Desk Inc.',
  verified: true,
  icon: 'message',
  url: 'https://tickets.example.com',
  kind: t('gallery.developers.consentHeader.caption'),
};

describe('ConsentHeader', () => {
  it('names the thing as a heading, who publishes it, that they are verified, and links their site', () => {
    render(<ConsentHeader subject={SUBJECT} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Ticket desk' })).toBeVisible();
    expect(screen.getByText(t('gallery.developers.consentHeader.caption'))).toBeVisible();
    expect(screen.getByText(t('ui.consentHeader.verified'))).toBeVisible();
    // An external link's name adds that it opens elsewhere.
    const link = screen.getByRole('link');
    expect(link).toHaveTextContent(t('ui.consentHeader.site', { publisher: 'Ticket Desk Inc.' }));
    expect(link).toHaveAttribute('href', 'https://tickets.example.com/');
  });

  it('warns about an unverified publisher, and has no link without a site', () => {
    render(<ConsentHeader subject={{ ...SUBJECT, verified: false, url: null }} headingLevel={3} />);
    expect(screen.getByRole('heading', { level: 3 })).toBeVisible();
    expect(screen.getByText(t('ui.consentHeader.unverified'))).toBeVisible();
    expect(screen.queryByText(t('ui.consentHeader.verified'))).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
