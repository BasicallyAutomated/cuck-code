import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppTabsBlock', () => {
  it('shows the first tab, and another when chosen', async () => {
    render(
      <TestApp
        blocks={[
          {
            id: 't',
            type: 'tabs',
            tabs: [
              { id: 'a', label: 'Log', children: [{ id: 'x', type: 'text', text: 'Log here' }] },
              { id: 'b', label: 'History', children: [{ id: 'y', type: 'text', text: 'All of it' }] },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByRole('tab', { name: 'Log', selected: true })).toBeVisible();
    expect(screen.getByText('Log here')).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect(screen.getByText('All of it')).toBeVisible();
  });
});
