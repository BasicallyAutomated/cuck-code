import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { BarChart } from './BarChart.tsx';
import { BarList } from './BarList.tsx';
import { DonutChart } from './DonutChart.tsx';
import { LineChart } from './LineChart.tsx';
import { Stat } from '../Stat/Stat.tsx';
import { Meter } from '../Meter/Meter.tsx';
import { Tile } from '../Tile/Tile.tsx';

afterEach(cleanup);

const series = [
  { id: 'a', label: 'Alpha', values: [1, 2, 3] },
  { id: 'b', label: 'Beta', values: [4, 5, 6] },
];

describe('charts', () => {
  it('hide their marks and carry the figures in a table named by the tile', () => {
    render(
      <Tile title={'Chart title' as never}>
        <LineChart categories={['x', 'y', 'z']} series={series} variant="area" />
      </Tile>,
    );
    const table = screen.getByRole('table', { name: 'Chart title' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual([t('ui.chart.category'), 'Alpha', 'Beta']);
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    const plot = document.querySelector('[data-ui="chart-plot"]');
    expect(plot).toHaveAttribute('aria-hidden', 'true');
  });

  it('give the n-th series the n-th brand chart slot, wrapping after the last', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ id: String(i), label: String(i), values: [i] }));
    const { container } = render(<BarChart categories={['only']} series={many} />);
    const slots = [...container.querySelectorAll('[data-ui="bar-chart"] [data-series]')]
      .filter((node) => node.tagName === 'SPAN' && node.closest('ul') === null)
      .map((node) => node.getAttribute('data-series'));
    expect(slots).toEqual(['1', '2', '3', '4', '5', '6', '1', '2']);
  });

  it('show a donut total and each share', () => {
    render(
      <DonutChart
        parts={[
          { id: 'a', label: 'A', value: 3 },
          { id: 'b', label: 'B', value: 1 },
        ]}
      />,
    );
    expect(document.body).toHaveTextContent('75%');
    expect(document.body).toHaveTextContent('25%');
    expect(document.body).toHaveTextContent(t('ui.chart.total'));
  });

  it('size ranked bars against the leader', () => {
    const { container } = render(
      <BarList
        parts={[
          { id: 'a', label: 'A', value: 200 },
          { id: 'b', label: 'B', value: 50 },
        ]}
      />,
    );
    const widths = [...container.querySelectorAll<HTMLElement>('[data-series]')].map((bar) => bar.style.inlineSize);
    expect(widths).toEqual(['100%', '25%']);
  });
});

describe('Stat', () => {
  it('says the change in words and tones it by what it means', () => {
    const { container, rerender } = render(<Stat value={10} change={0.1} />);
    expect(container).toHaveTextContent(t('ui.stat.change.up', { value: '10%' }));
    expect(container.querySelector('[class*="tone-success"]')).not.toBeNull();
    rerender(<Stat value={10} change={0.1} changeIntent="decrease" />);
    expect(container.querySelector('[class*="tone-danger"]')).not.toBeNull();
    rerender(<Stat value={10} change={0} />);
    expect(container).toHaveTextContent(t('ui.stat.change.flat'));
  });
});

describe('Meter', () => {
  it('is a meter read the way it is shown', () => {
    render(<Meter label="Signups" value={640} max={1000} />);
    const meter = screen.getByRole('meter', { name: 'Signups' });
    expect(meter).toHaveAttribute('aria-valuetext', t('ui.chart.valueOf', { value: '640', max: '1,000' }));
    expect(meter).toHaveAttribute('aria-valuenow', '640');
  });
});
