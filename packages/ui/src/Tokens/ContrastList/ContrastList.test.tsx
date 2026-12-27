import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ContrastList } from './ContrastList.tsx';

afterEach(cleanup);

describe('ContrastList', () => {
  it('lists each pair by name with its verdict, findable by its roles', () => {
    const label = t('ui.colorSample.pairs', { scheme: t('gallery.brand.schemes.light') });
    render(
      <ContrastList
        label={label}
        items={[
          { id: 'a', fg: 'fg', bg: 'surface', ratio: 9.5, min: 4.5 },
          { id: 'b', fg: 'fgSubtle', bg: 'surface:active', ratio: 2.9, min: 3 },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: label });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(t('ui.contrastList.pair', { fg: 'fg', bg: 'surface' }));
    expect(rows[1]).toHaveAttribute('data-bg', 'surface:active');
    expect(rows[1]).toHaveTextContent(t('ui.contrastBadge.fail', { ratio: '2.90', min: '3' }));
  });
});
