import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppGridBlock', () => {
  it('holds its children in the column count the block asks for', () => {
    render(
      <TestApp
        blocks={[
          {
            id: 'g',
            type: 'grid',
            columns: 3,
            children: [
              { id: 'a', type: 'text', text: 'One' },
              { id: 'b', type: 'text', text: 'Two' },
            ],
          },
        ]}
      />,
    );
    const grid = document.querySelector('[data-ui="app-grid-block"]');
    expect(grid).toHaveAttribute('data-columns', '3');
    expect(grid).toContainElement(screen.getByText('One'));
    expect(grid).toContainElement(screen.getByText('Two'));
  });
});
