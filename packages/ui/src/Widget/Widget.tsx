/**
 * Widget — the registry renderer for server-composed widgets: one library component per contract widget kind.
 * The server decides which widgets a page has, their order and size; this table decides how each kind looks. A
 * new kind is a contract type plus one entry here (the mapped type makes a missing entry a compile error).
 *
 * It lives in the library (not in a feature) because several features render widgets (dashboard, lab) and
 * features never import each other. It imports contract TYPES only, like ./types.ts.
 */
import type { ReactNode } from 'react';
import type { DashboardWidget, DashboardWidgetKind } from '../contract/app-contract.generated.ts';
import { t } from '../adapters/strings.ts';
import type { IconName, TileSize, Tone, WidgetProps } from '../types.ts';
import { ActivityList } from '../ActivityList/ActivityList.tsx';
import { BarChart } from '../Chart/BarChart.tsx';
import { BarList } from '../Chart/BarList.tsx';
import { DonutChart } from '../Chart/DonutChart.tsx';
import { formatValue } from '../Chart/format.ts';
import { LineChart } from '../Chart/LineChart.tsx';
import { Meter } from '../Meter/Meter.tsx';
import { Stack } from '../Stack/Stack.tsx';
import { Stat } from '../Stat/Stat.tsx';
import { Table, TableBody, TableCell, TableHead, TableRow } from '../Table/Table.tsx';
import { Text } from '../Text/Text.tsx';
import { Tile } from '../Tile/Tile.tsx';
import { bucketLabels } from './format.ts';

type WidgetOf<K extends DashboardWidgetKind> = Extract<DashboardWidget, { readonly kind: K }>;

const RENDERERS: { readonly [K in DashboardWidgetKind]: (widget: WidgetOf<K>) => ReactNode } = {
  stat: (widget) => (
    <Stat
      value={widget.value}
      format={widget.format}
      changeIntent={widget.changeIntent}
      {...(widget.change === undefined ? {} : { change: widget.change })}
      {...(widget.trend === undefined ? {} : { trend: widget.trend })}
    />
  ),
  timeseries: (widget) => {
    const categories = bucketLabels(widget);
    const categoryLabel = t(`ui.widget.categories.${widget.granularity}`);
    return widget.display === 'bar' ? (
      <BarChart
        categories={categories}
        series={widget.series}
        format={widget.format}
        categoryLabel={categoryLabel}
        stacked={widget.stacked === true}
      />
    ) : (
      <LineChart
        categories={categories}
        series={widget.series}
        format={widget.format}
        categoryLabel={categoryLabel}
        variant={widget.display}
      />
    );
  },
  breakdown: (widget) =>
    widget.display === 'donut' ? (
      <DonutChart parts={widget.parts} format={widget.format} />
    ) : (
      <BarList parts={widget.parts} format={widget.format} />
    ),
  goals: (widget) => (
    <Stack gap="4">
      {widget.goals.map((goal) => (
        <Meter key={goal.id} label={goal.label} value={goal.value} max={goal.target} format={widget.format} />
      ))}
    </Stack>
  ),
  activity: (widget) => <ActivityList items={widget.events} />,
  table: (widget) => (
    <Table label={t('ui.widget.tableRegion', { title: widget.title })}>
      <TableHead>
        <TableRow>
          {widget.columns.map((column) => (
            <TableCell key={column.id} header align={column.format === undefined ? 'start' : 'end'}>
              {column.label}
            </TableCell>
          ))}
        </TableRow>
      </TableHead>
      <TableBody>
        {widget.rows.map((row) => (
          <TableRow key={row.id}>
            {row.cells.map((cell, index) => {
              const column = widget.columns[index];
              const format = column?.format;
              return (
                <TableCell
                  key={column?.id ?? index}
                  header={index === 0}
                  align={format === undefined ? 'start' : 'end'}
                >
                  {typeof cell === 'number' ? formatValue(cell, format) : cell}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  ),
  note: (widget) => (
    <Text as="p" size="sm">
      {widget.body}
    </Text>
  ),
};

function renderBody<K extends DashboardWidgetKind>(widget: WidgetOf<K>): ReactNode {
  return (RENDERERS[widget.kind] as (widget: WidgetOf<K>) => ReactNode)(widget);
}

/** Notes are information bubbles: a toned tile. Everything else sits on the plain raised panel. */
function toneOf(widget: DashboardWidget): Tone {
  return widget.kind === 'note' ? widget.tone : 'neutral';
}

const NOTE_ICON: IconName = 'info';

export function Widget({ widget }: WidgetProps) {
  const size: TileSize = widget.size;
  const tone = toneOf(widget);
  return (
    <Tile
      title={widget.title}
      size={size}
      tone={tone}
      {...(widget.description === undefined ? {} : { description: widget.description })}
      {...(widget.kind === 'note' && tone === 'neutral' ? { icon: NOTE_ICON } : {})}
    >
      {renderBody(widget)}
    </Tile>
  );
}
