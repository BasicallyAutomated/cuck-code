import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ColorSample } from './ColorSample.tsx';

afterEach(cleanup);

const LIGHT = t('gallery.brand.schemes.light');

describe('ColorSample', () => {
  it('shows the scheme, each value, the tightest pair, and every pair behind a disclosure', async () => {
    const user = userEvent.setup();
    render(
      <ColorSample
        scheme="light"
        label={LIGHT}
        token="--cc-color-fg-muted"
        values={['#123456', 'oklch(40% 0.02 230)']}
        contrast={[
          { id: 'a', fg: 'fgMuted', bg: 'bg', ratio: 8.4, min: 4.5 },
          { id: 'b', fg: 'fgMuted', bg: 'surfaceSunken', ratio: 5.1, min: 4.5 },
        ]}
      />,
    );
    expect(screen.getByRole('group', { name: LIGHT })).toHaveAttribute('data-scheme', 'light');
    expect(screen.getByText('#123456')).toBeInTheDocument();
    expect(screen.getByText('oklch(40% 0.02 230)')).toBeInTheDocument();
    const pair = t('ui.contrastList.pair', { fg: 'fgMuted', bg: 'surfaceSunken' });
    expect(screen.getByText(t('ui.colorSample.tightest.other', { count: '2', pair }))).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
    await user.click(screen.getByRole('button', { name: t('ui.colorSample.show.other', { count: '2' }) }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('leads with the worst failing pair', () => {
    render(
      <ColorSample
        scheme="dark"
        label={t('gallery.brand.schemes.dark')}
        token="--cc-color-accent"
        values={['#abcdef']}
        contrast={[
          { id: 'a', fg: 'accent', bg: 'bg', ratio: 2.1, min: 4.5 },
          { id: 'b', fg: 'accent', bg: 'surface', ratio: 9, min: 4.5 },
        ]}
      />,
    );
    const pair = t('ui.contrastList.pair', { fg: 'accent', bg: 'bg' });
    expect(screen.getByText(t('ui.colorSample.failing.other', { failing: '1', count: '2', pair }))).toBeInTheDocument();
  });

  it('says so when the colour is in no contrast pair', () => {
    render(<ColorSample scheme="light" label={LIGHT} token="--cc-color-motif" values={['#654321']} contrast={[]} />);
    expect(screen.getByText(t('ui.colorSample.unchecked'))).toBeInTheDocument();
  });
});
