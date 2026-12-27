/**
 * Cost or tokens over the period, stacked by system: bars per hour (Today) or per day, an area chart past
 * `SPEND_BAR_BUCKETS_MAX` buckets; as a table, one row per bucket with its totals over every system.
 */
import { BarChart, LineChart, Tile } from '@cuckcode/ui';
import type { SpendGroup, SpendReport } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { SPEND_BAR_BUCKETS_MAX, costOf, timelineOf, tokensOf, type SpendRow } from './chart-data.ts';
import { SPEND_FILE_NAMES } from './csv.ts';
import { GroupTable } from './GroupTable.tsx';
import { bucketLabel, chartFormat } from './labels.ts';
import type { SpendMetric, SpendShow } from './params.ts';

export interface TimelineProps {
  readonly report: SpendReport;
  readonly metric: SpendMetric;
  readonly show: SpendShow;
  readonly labelOf: (group: SpendGroup) => string;
}

export function Timeline({ report, metric, show, labelOf }: TimelineProps) {
  const t = useCopy();
  const timeline = timelineOf(report, metric, labelOf, bucketLabel(report.period.bucket), t('spend.charts.rest'));
  const title = t(`spend.charts.overTime.${report.period.bucket}`);
  const format = chartFormat(metric);
  if (show === 'table') {
    const rows: SpendRow[] = timeline.buckets.map((bucket) => ({
      key: bucket.start,
      label: bucket.label,
      calls: bucket.totals.calls,
      cost: costOf(bucket.totals, 'yes'),
      equivalent: false,
      tokens: tokensOf(bucket.totals),
      unpricedCalls: bucket.totals.unpricedCalls,
      unpricedTokens: bucket.totals.unpricedTokens,
    }));
    return (
      <Tile title={title} size="full" headingLevel={3}>
        <GroupTable
          label={title}
          rows={rows}
          fileName={SPEND_FILE_NAMES.overTime}
          groupHeader={t('spend.table.columns.when')}
        />
      </Tile>
    );
  }
  const area = timeline.categories.length > SPEND_BAR_BUCKETS_MAX;
  return (
    <Tile title={title} description={t('spend.charts.overTimeNote')} size="full" headingLevel={3}>
      {area ? (
        <LineChart
          variant="area"
          categories={timeline.categories}
          series={timeline.series}
          format={format}
          categoryLabel={t('spend.table.columns.when')}
        />
      ) : (
        <BarChart
          stacked
          categories={timeline.categories}
          series={timeline.series}
          format={format}
          categoryLabel={t('spend.table.columns.when')}
        />
      )}
    </Tile>
  );
}
