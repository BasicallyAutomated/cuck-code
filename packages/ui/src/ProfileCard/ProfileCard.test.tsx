import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { StatusIndicator } from '../StatusIndicator/StatusIndicator.tsx';
import { ProfileCard } from './ProfileCard.tsx';

afterEach(cleanup);

const name = t('gallery.profileCard.name');

describe('ProfileCard', () => {
  it('names the person in a heading and the picture, with presence, detail rows and actions', () => {
    render(
      <ProfileCard
        name={name}
        avatar={{ initials: t('gallery.profileCard.initials') }}
        subtitle={t('gallery.profileCard.subtitle')}
        presence={<StatusIndicator tone="success">{t('gallery.profileCard.online')}</StatusIndicator>}
        meta={[
          { id: 'team', icon: 'user', content: t('gallery.profileCard.team') },
          { id: 'time', content: t('gallery.profileCard.time') },
        ]}
        actions={<Button>{t('gallery.profileCard.message')}</Button>}
        headingLevel={2}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    expect(screen.getByRole('img', { name })).toBeInTheDocument();
    expect(screen.getByText(t('gallery.profileCard.online'))).toBeInTheDocument();
    const rows = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([t('gallery.profileCard.team'), t('gallery.profileCard.time')]);
    expect(screen.getByRole('button', { name: t('gallery.profileCard.message') })).toBeInTheDocument();
  });

  it('defaults to an h3 and leaves out the parts it is not given', () => {
    render(<ProfileCard name={name} />);
    expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
});
