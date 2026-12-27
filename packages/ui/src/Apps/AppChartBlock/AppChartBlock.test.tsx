import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppChartBlock', () => {
  it("groups records by a choice field in its options' order and carries the figures as a data table", () => {
    render(
      <TestApp
        blocks={[
          {
            id: 'c',
            type: 'chart',
            chart: 'bar',
            title: 'Hours by kind',
            collection: 'tasks',
            groupBy: 'kind',
            measure: { op: 'sum', field: 'hours' },
          },
        ]}
      />,
    );
    const tile = screen.getByRole('region', { name: 'Hours by kind' });
    const table = within(tile).getByRole('table', { hidden: true });
    const rows = within(table).getAllByRole('row', { hidden: true });
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining(t('ui.apps.chart.measure.sum', { field: 'Hours' })),
      expect.stringMatching(/Bug.*5/),
      expect.stringMatching(/Feature.*8/),
    ]);
  });

  it('a donut of counts, and the empty state without records', () => {
    const blocks = [
      {
        id: 'c',
        type: 'chart',
        chart: 'donut',
        title: 'By kind',
        collection: 'tasks',
        groupBy: 'kind',
        measure: { op: 'count' },
      },
    ] as const;
    const { rerender } = render(<TestApp blocks={blocks} />);
    expect(screen.getByRole('region', { name: 'By kind' })).toHaveTextContent('Bug');
    rerender(<TestApp blocks={blocks} records={{ tasks: { status: 'success', data: [] } }} />);
    expect(screen.getByText(t('ui.apps.chart.empty'))).toBeVisible();
  });
});
