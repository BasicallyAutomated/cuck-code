import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyText } from '../../../../src/copy/index.ts';
import { Avatar } from '../Avatar/Avatar.tsx';
import { AvatarButton } from '../AvatarButton/AvatarButton.tsx';
import { DescriptionList } from '../DescriptionList/DescriptionList.tsx';
import { StatusIndicator } from '../StatusIndicator/StatusIndicator.tsx';
import { NavAction } from './NavAction.tsx';

afterEach(cleanup);

const copy = (text: string): CopyText => text as CopyText;

describe('Avatar picture', () => {
  it('keeps the initials until the picture loads, and again if it fails', () => {
    const { container } = render(<Avatar label={copy('Robin')} initials="RA" src="blob:me" />);
    const img = container.querySelector('img');
    expect(img).toHaveAttribute('alt', '');
    expect(img?.className).not.toMatch(/shown/);
    expect(screen.getByRole('img', { name: 'Robin' })).toHaveTextContent('RA');
    if (img) fireEvent.load(img);
    expect(container.querySelector('img')?.className).toMatch(/shown/);
    const loaded = container.querySelector('img');
    if (loaded) fireEvent.error(loaded);
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('AvatarButton and NavAction', () => {
  it('are buttons named by what they open, with decorative pictures', () => {
    const onClick = vi.fn();
    render(
      <>
        <AvatarButton
          label={copy('Profile and settings')}
          avatar={{ initials: 'RA' }}
          aria-haspopup="dialog"
          onClick={onClick}
        />
        <NavAction
          placement="rail"
          label={copy('Profile')}
          accessibleLabel={copy('Robin: profile and settings')}
          media={<Avatar label={copy('Robin')} initials="RA" />}
        />
      </>,
    );
    const button = screen.getByRole('button', { name: 'Profile and settings' });
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
    const action = screen.getByRole('button', { name: 'Robin: profile and settings' });
    expect(action).toHaveTextContent('Profile');
    expect(action).not.toHaveAttribute('aria-current');
    // Only the controls are exposed; the pictures inside are hidden.
    expect(screen.queryAllByRole('img')).toHaveLength(0);
  });
});

describe('StatusIndicator and DescriptionList', () => {
  it('say the status in words and pair terms with details', () => {
    render(
      <>
        <StatusIndicator tone="danger">{copy('Failed')}</StatusIndicator>
        <DescriptionList items={[{ id: 'owner', term: copy('Owner'), details: copy('Platform') }]} />
      </>,
    );
    expect(screen.getByText('Failed')).toBeVisible();
    expect(screen.getByRole('term')).toHaveTextContent('Owner');
    expect(screen.getByRole('definition')).toHaveTextContent('Platform');
  });
});
