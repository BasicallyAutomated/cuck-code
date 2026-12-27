/**
 * The Spending tab's controls: the period (Today, 7 days, 30 days, This month, Custom with two dates), what the
 * figures count (cost or tokens), and charts or tables. Every choice lands in the URL (./params.ts).
 */
import { DateRangePicker, Inline, SegmentedControl, Select, Stack, type DateRange } from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import type { SpendMetric, SpendShow } from './params.ts';
import { SPEND_PERIODS, toIsoDate, type SpendPeriod } from './period.ts';
import type { SpendView } from './use-spend.ts';

const PERIOD_COPY = {
  today: 'spend.period.today',
  '7d': 'spend.period.days7',
  '30d': 'spend.period.days30',
  month: 'spend.period.month',
  custom: 'spend.period.custom',
} as const satisfies Readonly<Record<SpendPeriod, string>>;

export function SpendControls({ view }: { readonly view: SpendView }) {
  const t = useCopy();
  const range: DateRange = {
    start: view.periodChoice === 'custom' && view.from !== null ? view.from : toIsoDate(new Date(view.resolved.from)),
    end:
      view.periodChoice === 'custom' && view.to !== null
        ? view.to
        : toIsoDate(new Date(Date.parse(view.resolved.to) - 1)),
  };
  return (
    <Stack gap="3">
      <Inline gap="3" wrap align="end">
        <Select<SpendPeriod>
          id="spend-period"
          label={t('spend.period.label')}
          value={view.periodChoice}
          options={SPEND_PERIODS.map((period) => ({ value: period, label: t(PERIOD_COPY[period]) }))}
          onChange={(period) => {
            view.choosePeriod(period, range.start ?? undefined, range.end ?? undefined);
          }}
        />
        <SegmentedControl<SpendMetric>
          label={t('spend.metric.label')}
          value={view.metric}
          options={[
            { value: 'cost', label: t('spend.metric.cost') },
            { value: 'tokens', label: t('spend.metric.tokens') },
          ]}
          onChange={(metric) => {
            view.set({ metric: metric === 'cost' ? null : metric });
          }}
        />
        <SegmentedControl<SpendShow>
          label={t('spend.show.label')}
          value={view.show}
          options={[
            { value: 'charts', label: t('spend.show.charts'), icon: 'routeAnalytics' },
            { value: 'table', label: t('spend.show.table'), icon: 'table' },
          ]}
          onChange={(show) => {
            view.set({ show: show === 'charts' ? null : show });
          }}
        />
      </Inline>
      {view.periodChoice === 'custom' ? (
        <DateRangePicker
          label={t('spend.period.range')}
          value={range}
          onChange={(next) => {
            if (next.start !== null && next.end !== null) view.choosePeriod('custom', next.start, next.end);
          }}
        />
      ) : null}
    </Stack>
  );
}
