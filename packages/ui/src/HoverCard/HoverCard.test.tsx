import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { paths } from '../../../../src/app/route-paths.ts';
import { t } from '../../../../src/copy/index.ts';
import { Text } from '../Text/Text.tsx';
import { HoverCard } from './HoverCard.tsx';

afterEach(cleanup);

const name = t('gallery.profileCard.name');
const body = t('gallery.profileCard.subtitle');

describe('HoverCard', () => {
  it('is a real in-app link whose preview opens on keyboard focus', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <HoverCard to={paths.route('settings')} label={name}>
          <Text>{body}</Text>
        </HoverCard>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name });
    expect(link).toHaveAttribute('href', paths.route('settings'));
    expect(screen.queryByText(body)).not.toBeInTheDocument();
    await user.tab();
    expect(link).toHaveFocus();
    expect(await screen.findByText(body)).toBeInTheDocument();
  });

  it('works outside a router as a plain document link', () => {
    render(
      <HoverCard to={paths.route('settings')} label={name}>
        <Text>{body}</Text>
      </HoverCard>,
    );
    expect(screen.getByRole('link', { name })).toHaveAttribute('href', paths.route('settings'));
  });
});
