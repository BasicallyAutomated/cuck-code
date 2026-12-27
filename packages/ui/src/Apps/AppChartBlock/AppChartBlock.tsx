/**
 * AppChartBlock — a collection charted (the props' JSDoc in ../../types.ts says when to use it): records grouped by a
 * field (groupRecords: a choice's options in order, dates in time order) and counted or measured, as bars, a line or
 * a donut on a Tile named by the block's title (the chart's hidden data table too). StateView's four states.
 */
import { t } from '../../adapters/strings.ts';
import type { AppChartBlockProps } from '../../types.ts';
import { BarChart } from '../../Chart/BarChart.tsx';
import { DonutChart } from '../../Chart/DonutChart.tsx';
import { LineChart } from '../../Chart/LineChart.tsx';
import { StateView } from '../../StateView/StateView.tsx';
import { Tile } from '../../Tile/Tile.tsx';
import { dataText, groupRecords, useAppRuntime } from '../runtime.ts';

export function AppChartBlock({ block }: AppChartBlockProps) {
  const runtime = useAppRuntime();
  const collection = runtime.collection(block.collection);
  const groupBy = collection?.fields.find((field) => field.id === block.groupBy);
  if (collection === undefined || groupBy === undefined) return null;
  const { op, field } = block.measure;
  const measured = collection.fields.find((candidate) => candidate.id === field);
  const seriesLabel =
    op === 'count' || measured === undefined
      ? t('ui.apps.chart.count')
      : t(`ui.apps.chart.measure.${op}`, { field: measured.label });
  return (
    <Tile title={block.title} headingLevel={runtime.headingLevel}>
      <StateView
        state={runtime.records(collection.id)}
        label={t('ui.apps.chart.region', { name: dataText(block.title) })}
        isEmpty={(records) => records.length === 0}
        empty={{ icon: 'blockChart', title: t('ui.apps.chart.empty') }}
      >
        {(records) => {
          const groups = groupRecords(records, groupBy, op, field);
          if (block.chart === 'donut') {
            return (
              <DonutChart parts={groups.map(({ id, label, value }) => ({ id: id === '' ? '-' : id, label, value }))} />
            );
          }
          const categories = groups.map((group) => group.label);
          const series = [{ id: 'measure', label: seriesLabel, values: groups.map((group) => group.value) }];
          const categoryLabel = dataText(groupBy.label);
          return block.chart === 'line' ? (
            <LineChart categories={categories} series={series} categoryLabel={categoryLabel} />
          ) : (
            <BarChart categories={categories} series={series} categoryLabel={categoryLabel} />
          );
        }}
      </StateView>
    </Tile>
  );
}
