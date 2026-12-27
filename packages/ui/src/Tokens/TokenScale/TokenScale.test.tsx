import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { TokenScale } from './TokenScale.tsx';

afterEach(cleanup);

describe('TokenScale', () => {
  it('is a named list of token cards, in order', () => {
    const label = t('gallery.brandShape.spaceList');
    render(
      <TokenScale
        label={label}
        layout="grid"
        items={['1', '2', '4'].map((step) => ({
          id: step,
          title: t('gallery.brandShape.space', { step }),
          token: `--cc-space-${step}`,
        }))}
      />,
    );
    const items = within(screen.getByRole('list', { name: label })).getAllByRole('listitem');
    expect(items.map((item) => item.getAttribute('data-token'))).toEqual([
      '--cc-space-1',
      '--cc-space-2',
      '--cc-space-4',
    ]);
  });
});
