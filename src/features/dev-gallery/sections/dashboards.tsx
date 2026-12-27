/**
 * Dashboards: Tile and DashboardGrid with every chart and figure the library offers, in each variant; then
 * Widget, the registry renderer, with one server-composed widget per contract kind.
 */
import type { DashboardWidget } from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import {
  ActivityList,
  BarChart,
  BarList,
  Callout,
  DashboardGrid,
  DonutChart,
  LineChart,
  Meter,
  Stack,
  Stat,
  Text,
  Tile,
  Widget,
} from '@cuckcode/ui';
import { GallerySection } from '../GallerySection.tsx';

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const DAYS = DAY_KEYS.map((day) => t(`gallery.dashboard.days.${day}`));
const TREND = [12, 15, 14, 19, 22, 17, 24, 26, 23, 29];
/** A fixed timestamp keeps the screenshot baseline stable. */
const AT = '2026-09-30T09:10:00.000Z';

export function DashboardsSection() {
  return (
    <GallerySection name="dashboards" title={t('gallery.sections.dashboards')}>
      <DashboardGrid>
        <Tile title={t('gallery.dashboard.visitors')} size="sm">
          <Stat value={48_210} format={{ kind: 'compact' }} change={0.124} trend={TREND} />
        </Tile>
        <Tile title={t('gallery.dashboard.revenue')} size="sm">
          <Stat value={12_480} format={{ kind: 'currency', currency: 'USD' }} change={-0.031} />
        </Tile>
        <Tile title={t('gallery.dashboard.errorRate')} size="sm">
          <Stat
            value={0.012}
            format={{ kind: 'percent' }}
            change={-0.2}
            changeIntent="decrease"
            trend={TREND.toReversed()}
          />
        </Tile>
        <Tile title={t('gallery.dashboard.flat')} size="sm">
          <Stat value={37} change={0} changeIntent="neutral" />
        </Tile>
        <Tile title={t('gallery.dashboard.trend')} description={t('gallery.dashboard.trendNote')} size="md">
          <LineChart
            categories={DAYS}
            series={[{ id: 'v', label: t('gallery.dashboard.visitors'), values: [320, 410, 380, 460, 520, 300, 280] }]}
          />
        </Tile>
        <Tile title={t('gallery.dashboard.area')} description={t('gallery.dashboard.areaNote')} size="md">
          <LineChart
            variant="area"
            categories={DAYS}
            series={[
              { id: 'free', label: t('gallery.dashboard.series.free'), values: [90, 120, 110, 140, 150, 80, 70] },
              { id: 'team', label: t('gallery.dashboard.series.team'), values: [40, 55, 60, 58, 70, 30, 25] },
              { id: 'business', label: t('gallery.dashboard.series.business'), values: [12, 18, 15, 22, 26, 8, 6] },
            ]}
          />
        </Tile>
        <Tile title={t('gallery.dashboard.grouped')} size="md">
          <BarChart
            categories={DAYS}
            format={{ kind: 'compact' }}
            series={[
              { id: 'n', label: t('gallery.dashboard.series.north'), values: [1200, 1500, 1400, 1800, 2100, 900, 800] },
              { id: 's', label: t('gallery.dashboard.series.south'), values: [800, 950, 1100, 1000, 1300, 600, 500] },
            ]}
          />
        </Tile>
        <Tile title={t('gallery.dashboard.stacked')} size="md">
          <BarChart
            stacked
            categories={DAYS}
            series={[
              { id: 'free', label: t('gallery.dashboard.series.free'), values: [30, 34, 36, 40, 41, 42, 44] },
              { id: 'team', label: t('gallery.dashboard.series.team'), values: [20, 22, 21, 25, 28, 28, 29] },
              { id: 'business', label: t('gallery.dashboard.series.business'), values: [10, 12, 14, 14, 15, 17, 18] },
            ]}
          />
        </Tile>
        <Tile title={t('gallery.dashboard.donut')} size="md">
          <DonutChart
            parts={(['search', 'direct', 'referral', 'social', 'email', 'other'] as const).map((part, index) => ({
              id: part,
              label: t(`gallery.dashboard.parts.${part}`),
              value: [420, 310, 160, 90, 60, 30][index] ?? 0,
            }))}
          />
        </Tile>
        <Tile title={t('gallery.dashboard.barList')} size="md">
          <BarList
            format={{ kind: 'compact' }}
            parts={(['home', 'pricing', 'docs', 'blog', 'changelog'] as const).map((page, index) => ({
              id: page,
              label: t(`gallery.dashboard.pages.${page}`),
              value: [18_400, 9_200, 7_800, 3_100, 1_250][index] ?? 0,
            }))}
          />
        </Tile>
        <Tile title={t('gallery.dashboard.goals')} size="md">
          <Stack gap="4">
            <Meter label={t('gallery.dashboard.goalItems.signups')} value={640} max={1000} />
            <Meter label={t('gallery.dashboard.goalItems.uptime')} value={0.998} max={1} format={{ kind: 'percent' }} />
            <Meter label={t('gallery.dashboard.goalItems.reviews')} value={0} max={20} />
          </Stack>
        </Tile>
        <Tile title={t('gallery.dashboard.activity')} size="md">
          <ActivityList
            items={[
              {
                id: 'deploy',
                title: t('gallery.dashboard.events.deployTitle'),
                detail: t('gallery.dashboard.events.deployDetail'),
                at: AT,
                tone: 'success',
              },
              {
                id: 'alert',
                title: t('gallery.dashboard.events.alertTitle'),
                detail: t('gallery.dashboard.events.alertDetail'),
                at: AT,
                tone: 'warning',
              },
              { id: 'note', title: t('gallery.dashboard.events.noteTitle'), at: AT },
            ]}
          />
        </Tile>
        {(['accent', 'success', 'warning', 'danger'] as const).map((tone) => (
          <Tile key={tone} title={t(`gallery.dashboard.tones.${tone}`)} tone={tone} size="sm">
            <Text as="p" size="sm">
              {t('gallery.dashboard.tones.body')}
            </Text>
          </Tile>
        ))}
        <Tile title={t('gallery.dashboard.tones.accent')} size="full">
          <Stack gap="3">
            {(['accent', 'success', 'warning', 'danger', 'neutral'] as const).map((tone) => (
              <Callout
                key={tone}
                tone={tone}
                title={t(`gallery.dashboard.tones.${tone === 'neutral' ? 'accent' : tone}`)}
              >
                {t('gallery.dashboard.tones.body')}
              </Callout>
            ))}
          </Stack>
        </Tile>
      </DashboardGrid>
      {/* @gen:specimens:dashboards */}
    </GallerySection>
  );
}

/** Seven days of buckets (UTC midnights), fixed so the baseline is stable. */
const BUCKETS = Array.from({ length: 7 }, (_, day) => new Date(Date.UTC(2026, 8, 21 + day)).toISOString());
const PAGE_KEYS = ['home', 'pricing', 'docs'] as const;
const PAGE_VIEWS = [18_400, 9_200, 7_800];

/** What a server might send: every DashboardWidgetKind once (Widget picks the component, the size and tone). */
const WIDGETS: readonly DashboardWidget[] = [
  {
    id: 'visitors',
    kind: 'stat',
    title: t('gallery.dashboard.visitors'),
    size: 'sm',
    value: 48_210,
    format: { kind: 'compact' },
    change: 0.124,
    changeIntent: 'increase',
    trend: TREND,
  },
  {
    id: 'note',
    kind: 'note',
    title: t('gallery.dashboard.tones.accent'),
    size: 'sm',
    tone: 'accent',
    body: t('gallery.widgets.note'),
  },
  {
    id: 'requests',
    kind: 'timeseries',
    title: t('gallery.widgets.requests'),
    size: 'md',
    display: 'bar',
    granularity: 'day',
    buckets: BUCKETS,
    format: { kind: 'compact' },
    series: [
      { id: 'n', label: t('gallery.dashboard.series.north'), values: [1200, 1500, 1400, 1800, 2100, 900, 800] },
      { id: 's', label: t('gallery.dashboard.series.south'), values: [800, 950, 1100, 1000, 1300, 600, 500] },
    ],
  },
  {
    id: 'sources',
    kind: 'breakdown',
    title: t('gallery.dashboard.donut'),
    size: 'md',
    display: 'donut',
    format: { kind: 'number' },
    parts: (['search', 'direct', 'referral', 'other'] as const).map((part, index) => ({
      id: part,
      label: t(`gallery.dashboard.parts.${part}`),
      value: [420, 310, 160, 30][index] ?? 0,
    })),
  },
  {
    id: 'goals',
    kind: 'goals',
    title: t('gallery.widgets.goals'),
    size: 'md',
    format: { kind: 'number' },
    goals: [
      { id: 'signups', label: t('gallery.dashboard.goalItems.signups'), value: 640, target: 1000 },
      { id: 'reviews', label: t('gallery.dashboard.goalItems.reviews'), value: 12, target: 20 },
    ],
  },
  {
    id: 'activity',
    kind: 'activity',
    title: t('gallery.dashboard.activity'),
    size: 'md',
    events: [
      {
        id: 'deploy',
        title: t('gallery.dashboard.events.deployTitle'),
        detail: t('gallery.dashboard.events.deployDetail'),
        at: AT,
        tone: 'success',
      },
      { id: 'note', title: t('gallery.dashboard.events.noteTitle'), at: AT, tone: 'neutral' },
    ],
  },
  {
    id: 'pages',
    kind: 'table',
    title: t('gallery.widgets.table'),
    size: 'full',
    columns: [
      { id: 'page', label: t('gallery.widgets.columns.page') },
      { id: 'views', label: t('gallery.widgets.columns.views'), format: { kind: 'number' } },
      { id: 'share', label: t('gallery.widgets.columns.share'), format: { kind: 'percent' } },
    ],
    rows: PAGE_KEYS.map((page, index) => {
      const views = PAGE_VIEWS[index] ?? 0;
      return { id: page, cells: [t(`gallery.dashboard.pages.${page}`), views, views / 35_400] };
    }),
  },
];

export function WidgetsSection() {
  return (
    <GallerySection name="widgets" title={t('gallery.sections.widgets')}>
      <DashboardGrid>
        {WIDGETS.map((widget) => (
          <Widget key={widget.id} widget={widget} />
        ))}
      </DashboardGrid>
      {/* @gen:specimens:widgets */}
    </GallerySection>
  );
}
