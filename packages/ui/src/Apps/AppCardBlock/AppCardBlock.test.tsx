import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppCardBlock', () => {
  it('a titled card is a section named by its heading, around its blocks', () => {
    render(
      <TestApp
        blocks={[{ id: 'c', type: 'card', title: 'Calculator', children: [{ id: 't', type: 'text', text: 'Inside' }] }]}
      />,
    );
    const section = screen.getByRole('region', { name: 'Calculator' });
    expect(section).toContainElement(screen.getByText('Inside'));
  });

  it('an untitled card is no landmark', () => {
    render(<TestApp blocks={[{ id: 'c', type: 'card', children: [{ id: 't', type: 'text', text: 'Inside' }] }]} />);
    expect(screen.getByText('Inside')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Inside' })).toBeNull();
  });
});
