import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ModerationContact } from './ModerationContact.tsx';

afterEach(cleanup);

describe('ModerationContact', () => {
  it('the team’s address as a mail link and the guidelines link', () => {
    render(
      <ModerationContact
        text={t('gallery.moderation.moderationContact.text')}
        email="safety@example.com"
        emailLabel={t('gallery.moderation.moderationContact.email')}
        guidelinesUrl="https://example.com/community-guidelines"
        guidelinesLabel={t('gallery.moderation.moderationContact.guidelines')}
      />,
    );
    expect(screen.getByRole('link', { name: t('gallery.moderation.moderationContact.email') })).toHaveAttribute(
      'href',
      'mailto:safety@example.com',
    );
    expect(
      screen.getByRole('link', { name: new RegExp(t('gallery.moderation.moderationContact.guidelines')) }),
    ).toHaveAttribute('href', 'https://example.com/community-guidelines');
  });

  it('without guidelines, only the mail link', () => {
    render(
      <ModerationContact
        text={t('gallery.moderation.moderationContact.text')}
        email="safety@example.com"
        emailLabel={t('gallery.moderation.moderationContact.email')}
      />,
    );
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});
