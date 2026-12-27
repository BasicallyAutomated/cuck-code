import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { formatValue } from '../../Chart/format.ts';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppInputBlock', () => {
  it("sets its variable, and a calculation reads it at once (a toggle is 1 or 0, a choice its option's value)", async () => {
    render(
      <TestApp
        blocks={[
          { id: 'rush', type: 'input', variable: 'rush' },
          { id: 'size', type: 'input', variable: 'size' },
          {
            id: 'total',
            type: 'stat',
            label: 'Total',
            value: { kind: 'expression', expression: 'rate * size * if(rush, 2, 1)' },
          },
        ]}
      />,
    );
    const total = (): HTMLElement => screen.getByRole('region', { name: 'Total' });
    expect(total()).toHaveTextContent(formatValue(50));
    await userEvent.click(screen.getByRole('switch', { name: 'Rush' }));
    expect(total()).toHaveTextContent(formatValue(100));
  });

  it('renders nothing for a variable the app does not have', () => {
    const { container } = render(<TestApp blocks={[{ id: 'x', type: 'input', variable: 'nope' }]} />);
    expect(container.querySelector('input')).toBeNull();
  });
});
