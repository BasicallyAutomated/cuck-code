import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppBlockList', () => {
  it("renders a container's children in order, nested", () => {
    render(
      <TestApp
        blocks={[
          {
            id: 'card',
            type: 'card',
            children: [
              { id: 'a', type: 'text', text: 'Alpha' },
              { id: 'grid', type: 'grid', columns: 2, children: [{ id: 'b', type: 'text', text: 'Beta' }] },
            ],
          },
        ]}
      />,
    );
    const alpha = screen.getByText('Alpha');
    const beta = screen.getByText('Beta');
    expect(alpha.compareDocumentPosition(beta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
