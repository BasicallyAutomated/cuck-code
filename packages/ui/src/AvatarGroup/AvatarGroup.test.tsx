import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { AvatarGroupPerson } from '../types.ts';
import { AvatarGroup } from './AvatarGroup.tsx';

afterEach(cleanup);

const IDS = ['ada', 'grace', 'linus', 'mae', 'alan', 'katherine', 'tim'] as const;
const PEOPLE: readonly AvatarGroupPerson[] = IDS.map((id) => ({
  id,
  label: t(`gallery.people.${id}`),
  initials: t(`gallery.people.initials.${id}`),
}));
const list = (items: readonly string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(items);

describe('AvatarGroup', () => {
  it('is one image named by everyone it shows', () => {
    render(<AvatarGroup people={PEOPLE.slice(0, 3)} />);
    const names = PEOPLE.slice(0, 3).map((person) => person.label);
    expect(screen.getByRole('img', { name: list(names) })).toBeInTheDocument();
    // The drawn avatars are decoration inside it.
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });

  it('draws up to max avatars, then +N, and names the rest as a count', () => {
    render(<AvatarGroup people={PEOPLE} max={4} label={t('gallery.avatarGroup.editors')} />);
    const shown = PEOPLE.slice(0, 4).map((person) => person.label);
    const name = t('ui.avatarGroup.named', {
      label: t('gallery.avatarGroup.editors'),
      people: list([...shown, t('ui.avatarGroup.more.other', { count: '3' })]),
    });
    const group = screen.getByRole('img', { name });
    expect(group).toHaveTextContent(t('ui.avatarGroup.overflow', { count: '3' }));
  });

  it('never draws +1: one extra person is drawn instead', () => {
    const { container } = render(<AvatarGroup people={PEOPLE.slice(0, 5)} max={4} />);
    expect(container).not.toHaveTextContent(t('ui.avatarGroup.overflow', { count: '1' }));
    expect(container.querySelectorAll('[data-ui="avatar"]')).toHaveLength(5);
  });
});
