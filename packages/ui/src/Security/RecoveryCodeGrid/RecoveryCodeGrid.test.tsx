import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { RecoveryCodeGrid } from './RecoveryCodeGrid.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('RecoveryCodeGrid', () => {
  it('lists every code in order, a used one said in words', () => {
    render(
      <RecoveryCodeGrid label={c('Recovery codes')} codes={['aaaaa-11111', 'bbbbb-22222']} used={['bbbbb-22222']} />,
    );
    const list = screen.getByRole('list', { name: 'Recovery codes' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('aaaaa-11111');
    expect(
      within(items[1] as HTMLElement).getByText(t('ui.recoveryCodes.used', { code: 'bbbbb-22222' })),
    ).toBeInTheDocument();
  });
});
