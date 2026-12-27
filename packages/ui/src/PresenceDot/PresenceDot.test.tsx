import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { Presence } from '../types.ts';
import { Avatar } from '../Avatar/Avatar.tsx';
import { PresenceDot } from './PresenceDot.tsx';

afterEach(cleanup);

const PRESENCES: readonly Presence[] = ['online', 'away', 'busy', 'offline'];

describe('PresenceDot', () => {
  it('is an image named by the presence', () => {
    render(<PresenceDot presence="away" />);
    expect(screen.getByRole('img', { name: t('ui.presence.label.away') })).toBeInTheDocument();
  });

  it('draws a different shape for every state (never colour alone)', () => {
    const shapes = PRESENCES.map((presence) => {
      const { container, unmount } = render(<PresenceDot presence={presence} />);
      const d = container.querySelector('path')?.getAttribute('d');
      unmount();
      return d;
    });
    expect(new Set(shapes).size).toBe(PRESENCES.length);
  });
});

describe('Avatar presence', () => {
  const name = t('gallery.people.ada');

  it('names the person with their presence and draws the glyph decoratively', () => {
    render(<Avatar label={name} initials="AL" presence="busy" />);
    const avatar = screen.getByRole('img', { name: t('ui.presence.named.busy', { name }) });
    expect(avatar.querySelector('[data-ui="presence-dot"]')).toHaveAttribute('aria-hidden', 'true');
  });

  it('renders exactly as before without presence', () => {
    render(<Avatar label={name} initials="AL" />);
    const avatar = screen.getByRole('img', { name });
    expect(avatar.querySelector('[data-ui="presence-dot"]')).toBeNull();
    expect(avatar.children).toHaveLength(1);
  });
});
