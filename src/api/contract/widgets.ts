/**
 * Server-composed widgets: the shared shape behind the dashboard, the Lab's figures and `Widget` in packages/ui/src (one
 * library component per `kind`). Not a feature's API — core contract types any feature may return. Text fields
 * (titles, labels, details) are data, rendered as-is; numbers are raw and formatted on the client for the user's
 * locale by `format`.
 */
import type { Id, IsoTimestamp } from './common.ts';

/**
 * How a number is shown: `number` (grouped digits), `compact` (12.4K), `percent` (the value is a fraction:
 * 0.42 → 42%), `currency` (ISO 4217 code), `duration` (the value is seconds).
 */
export type MetricFormat =
  | { readonly kind: 'number' }
  | { readonly kind: 'compact' }
  | { readonly kind: 'percent' }
  | { readonly kind: 'currency'; readonly currency: string }
  | { readonly kind: 'duration' };

/** Relative width on the dashboard grid: a quarter, half, three quarters or the whole row on wide screens. */
export type WidgetSize = 'sm' | 'md' | 'lg' | 'full';

/** Whether a rise is good news (revenue), bad news (errors), or neither (volume). Drives the change's tone. */
export type ChangeIntent = 'increase' | 'decrease' | 'neutral';

export type WidgetTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

interface WidgetBase {
  readonly id: Id;
  readonly title: string;
  readonly description?: string;
  readonly size: WidgetSize;
}

/** One headline figure, its change against the previous period and an optional small trend. */
export interface StatWidget extends WidgetBase {
  readonly kind: 'stat';
  readonly value: number;
  readonly format: MetricFormat;
  /** Fractional change vs the previous period (0.12 = +12%); absent when there is nothing to compare with. */
  readonly change?: number;
  readonly changeIntent: ChangeIntent;
  /** Recent values, oldest first (a sparkline). */
  readonly trend?: readonly number[];
}

export interface DashboardSeries {
  readonly id: Id;
  readonly label: string;
  /** One value per bucket, aligned with `buckets`. */
  readonly values: readonly number[];
}

/** Values over time, one or more series sharing the time buckets. */
export interface TimeSeriesWidget extends WidgetBase {
  readonly kind: 'timeseries';
  readonly display: 'line' | 'area' | 'bar';
  /** Bars stacked rather than side by side (bar display only). */
  readonly stacked?: boolean;
  readonly granularity: 'hour' | 'day' | 'week' | 'month';
  /** Bucket start times, oldest first. */
  readonly buckets: readonly IsoTimestamp[];
  readonly series: readonly DashboardSeries[];
  readonly format: MetricFormat;
}

export interface DashboardPart {
  readonly id: Id;
  readonly label: string;
  readonly value: number;
}

/** A whole split into parts: a donut (share of a total) or ranked bars (largest first). */
export interface BreakdownWidget extends WidgetBase {
  readonly kind: 'breakdown';
  readonly display: 'donut' | 'bars';
  readonly parts: readonly DashboardPart[];
  readonly format: MetricFormat;
}

export interface DashboardGoal {
  readonly id: Id;
  readonly label: string;
  readonly value: number;
  readonly target: number;
}

/** Progress towards targets. */
export interface GoalsWidget extends WidgetBase {
  readonly kind: 'goals';
  readonly goals: readonly DashboardGoal[];
  readonly format: MetricFormat;
}

export interface DashboardEvent {
  readonly id: Id;
  readonly title: string;
  readonly detail?: string;
  readonly at: IsoTimestamp;
  readonly tone: WidgetTone;
}

/** Recent events, newest first. */
export interface ActivityWidget extends WidgetBase {
  readonly kind: 'activity';
  readonly events: readonly DashboardEvent[];
}

export interface DashboardColumn {
  readonly id: Id;
  readonly label: string;
  /** Absent = text cells. */
  readonly format?: MetricFormat;
}

/** A small data table (top items). Each row has one cell per column, in column order. */
export interface TableWidget extends WidgetBase {
  readonly kind: 'table';
  readonly columns: readonly DashboardColumn[];
  readonly rows: readonly { readonly id: Id; readonly cells: readonly (string | number)[] }[];
}

/** A short highlighted message: an insight, a tip, a warning. */
export interface NoteWidget extends WidgetBase {
  readonly kind: 'note';
  readonly tone: WidgetTone;
  readonly body: string;
}

export type DashboardWidget =
  StatWidget | TimeSeriesWidget | BreakdownWidget | GoalsWidget | ActivityWidget | TableWidget | NoteWidget;

export type DashboardWidgetKind = DashboardWidget['kind'];
