import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import type { SplitDraft } from '../../types.ts';
import { formatAmount } from '../format.ts';
import { splitRemainder } from '../format.ts';
import { SplitEditor } from './SplitEditor.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;
const usd = (amountMinor: number) => ({ amountMinor, currency: 'USD' });
const CATEGORIES = [
  { value: 'groceries', label: c('Groceries') },
  { value: 'shopping', label: c('Shopping') },
];

function Editor({ initial }: { readonly initial: readonly SplitDraft[] }) {
  const [parts, setParts] = useState(initial);
  const next = useRef(10);
  return (
    <SplitEditor
      label={c('Split $86.00')}
      total={usd(-8_600)}
      categories={CATEGORIES}
      parts={parts}
      onChange={setParts}
      newId={() => `p${String((next.current += 1))}`}
    />
  );
}

describe('SplitEditor', () => {
  it('says what is left to assign, then that it is fully assigned', async () => {
    const user = userEvent.setup();
    render(
      <Editor
        initial={[
          { id: 'a', categoryId: 'groceries', amountMinor: 6_200, note: '' },
          { id: 'b', categoryId: 'shopping', amountMinor: 1_400, note: '' },
        ]}
      />,
    );
    expect(screen.getByRole('group', { name: 'Split $86.00' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      t('ui.finance.split.left', { amount: formatAmount(usd(1_000)) }),
    );
    await user.click(screen.getByRole('button', { name: t('ui.finance.split.add') }));
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.finance.split.balanced'));
  });

  it('keeps at least two parts', () => {
    render(
      <Editor
        initial={[
          { id: 'a', categoryId: 'groceries', amountMinor: 8_600, note: '' },
          { id: 'b', categoryId: 'shopping', amountMinor: 0, note: '' },
        ]}
      />,
    );
    expect(screen.getByRole('button', { name: t('ui.finance.split.remove', { number: '1' }) })).toBeDisabled();
  });

  it('computes the remainder from the total’s size', () => {
    const parts = [{ id: 'a', categoryId: 'g', amountMinor: 9_000, note: '' }];
    expect(splitRemainder(-8_600, parts)).toBe(-400);
    expect(splitRemainder(8_600, [])).toBe(8_600);
  });
});
