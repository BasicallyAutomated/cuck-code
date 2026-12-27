import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppListBlock', () => {
  it('lists the records newest first, a main and a second line each', () => {
    render(
      <TestApp
        blocks={[
          {
            id: 'l',
            type: 'list',
            title: 'Recent',
            collection: 'tasks',
            primary: 'title',
            secondary: 'kind',
            allowDelete: true,
          },
        ]}
        onDeleteRecord={vi.fn()}
      />,
    );
    const list = screen.getByRole('list', { name: 'Recent' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Crash on save'),
      expect.stringContaining('Dark mode'),
      expect.stringContaining('Fix login'),
    ]);
    expect(items[1]).toHaveTextContent('Feature');
    expect(
      within(items[0] ?? list).getByRole('button', {
        name: t('ui.apps.records.deleteNamed', { name: 'Crash on save' }),
      }),
    ).toBeVisible();
  });

  it('is empty without records', () => {
    render(
      <TestApp
        blocks={[{ id: 'l', type: 'list', collection: 'tasks', primary: 'title' }]}
        records={{ tasks: { status: 'success', data: [] } }}
      />,
    );
    expect(screen.getByText(t('ui.apps.records.empty'))).toBeVisible();
  });
});
