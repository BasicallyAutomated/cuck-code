import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { AcceptTermsScreen } from './AcceptTermsScreen.tsx';

afterEach(cleanup);

describe('AcceptTermsScreen', () => {
  it('the screen (main, focused h1), each document with Read, then Accept and the way out', async () => {
    const user = userEvent.setup();
    const onRead = vi.fn();
    const onAccept = vi.fn();
    const signOut = vi.fn();
    render(
      <AcceptTermsScreen
        title={t('gallery.privacy.acceptTermsScreen.title')}
        description={t('gallery.privacy.acceptTermsScreen.description')}
        documents={[
          {
            id: 'terms',
            title: t('gallery.privacy.acceptTermsScreen.terms'),
            version: '2.0',
            effective: '2026-11-01',
            onRead,
          },
        ]}
        onAccept={onAccept}
        secondaryAction={{ label: t('gallery.privacy.acceptTermsScreen.signOut'), onClick: signOut }}
      />,
    );
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    const list = screen.getByRole('list', { name: t('ui.acceptTerms.documents') });
    expect(list).toHaveTextContent(t('gallery.privacy.acceptTermsScreen.terms'));
    await user.click(screen.getByRole('button', { name: t('ui.acceptTerms.read') }));
    expect(onRead).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: t('ui.acceptTerms.accept') }));
    expect(onAccept).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: t('gallery.privacy.acceptTermsScreen.signOut') }));
    expect(signOut).toHaveBeenCalledOnce();
  });
});
