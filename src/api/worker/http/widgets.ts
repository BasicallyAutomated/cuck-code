/**
 * Server-composed widgets over HTTP: the schemas of the shared widget contract (src/api/contract/widgets.ts), used
 * by every feature that returns widgets (dashboard, Lab).
 */
import * as z from 'zod';
import type { ChangeIntent, DashboardWidget, TimeSeriesWidget, WidgetSize, WidgetTone } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';

const ENUMS = {
  widgetSize: ['sm', 'md', 'lg', 'full'] as const satisfies readonly WidgetSize[],
  widgetTone: ['neutral', 'accent', 'success', 'warning', 'danger'] as const satisfies readonly WidgetTone[],
  changeIntent: ['increase', 'decrease', 'neutral'] as const satisfies readonly ChangeIntent[],
  seriesDisplay: ['line', 'area', 'bar'] as const satisfies readonly TimeSeriesWidget['display'][],
  granularity: ['hour', 'day', 'week', 'month'] as const satisfies readonly TimeSeriesWidget['granularity'][],
  breakdownDisplay: ['donut', 'bars'] as const satisfies readonly ('donut' | 'bars')[],
} as const;

const WIDGET = {
  stat: 'stat',
  timeseries: 'timeseries',
  breakdown: 'breakdown',
  goals: 'goals',
  activity: 'activity',
  table: 'table',
  note: 'note',
} as const satisfies Readonly<Record<string, DashboardWidget['kind']>>;

const FORMAT = {
  number: 'number',
  compact: 'compact',
  percent: 'percent',
  currency: 'currency',
  duration: 'duration',
} as const;

const DISCRIMINATOR = 'kind' as const;

/** A dashboard figure (zod 4 numbers are finite: NaN and ±Infinity are refused). */
const figure = z.number();

export const metricFormatSchema = z.discriminatedUnion(DISCRIMINATOR, [
  z.object({ kind: z.literal(FORMAT.number) }).readonly(),
  z.object({ kind: z.literal(FORMAT.compact) }).readonly(),
  z.object({ kind: z.literal(FORMAT.percent) }).readonly(),
  z.object({ kind: z.literal(FORMAT.currency), currency: z.string().regex(/^[A-Z]{3}$/) }).readonly(),
  z.object({ kind: z.literal(FORMAT.duration) }).readonly(),
]);

const widgetBase = {
  id,
  title: z.string(),
  description: z.string().exactOptional(),
  size: z.enum(ENUMS.widgetSize),
};

const dashboardSeriesSchema = z.object({ id, label: z.string(), values: z.array(figure).readonly() }).readonly();
const dashboardPartSchema = z.object({ id, label: z.string(), value: figure }).readonly();

export const statWidgetSchema = z
  .object({
    ...widgetBase,
    kind: z.literal(WIDGET.stat),
    value: figure,
    format: metricFormatSchema,
    change: figure.exactOptional(),
    changeIntent: z.enum(ENUMS.changeIntent),
    trend: z.array(figure).readonly().exactOptional(),
  })
  .readonly();

export const timeSeriesWidgetSchema = z
  .object({
    ...widgetBase,
    kind: z.literal(WIDGET.timeseries),
    display: z.enum(ENUMS.seriesDisplay),
    stacked: z.boolean().exactOptional(),
    granularity: z.enum(ENUMS.granularity),
    buckets: z.array(timestamp).readonly(),
    series: z.array(dashboardSeriesSchema).readonly(),
    format: metricFormatSchema,
  })
  .readonly();

export const dashboardWidgetSchema = z.discriminatedUnion(DISCRIMINATOR, [
  statWidgetSchema,
  timeSeriesWidgetSchema,
  z
    .object({
      ...widgetBase,
      kind: z.literal(WIDGET.breakdown),
      display: z.enum(ENUMS.breakdownDisplay),
      parts: z.array(dashboardPartSchema).readonly(),
      format: metricFormatSchema,
    })
    .readonly(),
  z
    .object({
      ...widgetBase,
      kind: z.literal(WIDGET.goals),
      goals: z.array(z.object({ id, label: z.string(), value: figure, target: figure }).readonly()).readonly(),
      format: metricFormatSchema,
    })
    .readonly(),
  z
    .object({
      ...widgetBase,
      kind: z.literal(WIDGET.activity),
      events: z
        .array(
          z
            .object({
              id,
              title: z.string(),
              detail: z.string().exactOptional(),
              at: timestamp,
              tone: z.enum(ENUMS.widgetTone),
            })
            .readonly(),
        )
        .readonly(),
    })
    .readonly(),
  z
    .object({
      ...widgetBase,
      kind: z.literal(WIDGET.table),
      columns: z
        .array(z.object({ id, label: z.string(), format: metricFormatSchema.exactOptional() }).readonly())
        .readonly(),
      rows: z.array(z.object({ id, cells: z.array(z.union([z.string(), figure])).readonly() }).readonly()).readonly(),
    })
    .readonly(),
  z
    .object({ ...widgetBase, kind: z.literal(WIDGET.note), tone: z.enum(ENUMS.widgetTone), body: z.string() })
    .readonly(),
]);
