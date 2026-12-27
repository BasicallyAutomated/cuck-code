import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { LegalLinks } from './LegalLinks.tsx';

afterEach(cleanup);

describe('LegalLinks', () => {
  it('a named navigation list: pages as links, an action as a button opening a dialog', async () => {
    const user = userEvent.setup();
    const choices = vi.fn();
    render(
      <LegalLinks
        label={t('gallery.privacy.legalLinks.label')}
        links={[
          { id: 'terms', label: t('gallery.privacy.legalLinks.terms'), to: '/legal/terms' },
          { id: 'choices', label: t('gallery.privacy.legalLinks.choices'), onSelect: choices },
        ]}
      />,
    );
    const nav = screen.getByRole('navigation', { name: t('gallery.privacy.legalLinks.label') });
    expect(nav.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByRole('link', { name: t('gallery.privacy.legalLinks.terms') })).toHaveAttribute(
      'href',
      '/legal/terms',
    );
    const action = screen.getByRole('button', { name: t('gallery.privacy.legalLinks.choices') });
    expect(action).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(action);
    expect(choices).toHaveBeenCalledOnce();
  });
});
