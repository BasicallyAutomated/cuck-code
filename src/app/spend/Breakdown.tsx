/**
 * One breakdown tile of the Spending tab: as charts, a ranked bar list (and a donut for the systems) with a row of
 * buttons that drill into a group; as a table, the same rows sortable with their CSV. A subscription's group says
 * "equivalent, not billed" on its bar. The figures are the metric the view shows (cost or tokens).
 */
import {
  BarList,
  Button,
  DonutChart,
  Inline,
  Stack,
  StateView,
  Tile,
  type AsyncState,
  type TileSize,
} from '@cuckcode/ui';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { partsOf, type SpendRow } from './chart-data.ts';
import { GroupTable } from './GroupTable.tsx';
import { asCopy, chartFormat } from './labels.ts';
import type { SpendMetric, SpendShow } from './params.ts';

/** How many groups get a drill button under a chart (the table lists every one). */
export const DRILL_BUTTONS_MAX = 8;

export interface BreakdownProps {
  readonly title: CopyText;
  readonly description?: CopyText | undefined;
  /** The rows, or the query's loading or error state (the tile shows all four states). */
  readonly state: AsyncState<readonly SpendRow[]>;
  readonly metric: SpendMetric;
  readonly show: SpendShow;
  readonly fileName: string;
  readonly donut?: boolean;
  readonly size?: TileSize;
  readonly onOpen?: ((row: SpendRow) => void) | undefined;
}

/**
 * The rows as chart parts in the metric: a subscription's labelled as an equivalent, and a group none of whose calls
 * had a price named so (its bar is empty, never read as $0).
 */
function useParts(rows: readonly SpendRow[], metric: SpendMetric) {
  const t = useCopy();
  return partsOf(rows, metric).map((part, index) => {
    const row = rows[index];
    if (metric !== 'cost' || row === undefined) return part;
    if (row.cost === null) return { ...part, label: t('spend.charts.noPriceLabel', { name: part.label }) };
    return row.equivalent ? { ...part, label: t('spend.charts.equivalentLabel', { name: part.label }) } : part;
  });
}

function Body({
  rows,
  ...props
}: Omit<BreakdownProps, 'state' | 'size' | 'description'> & { readonly rows: readonly SpendRow[] }) {
  const { title, metric, show, fileName, donut = false, onOpen } = props;
  const t = useCopy();
  const parts = useParts(rows, metric);
  const format = chartFormat(metric);
  if (show === 'table') return <GroupTable label={title} rows={rows} fileName={fileName} onOpen={onOpen} />;
  return (
    <Stack gap="3">
      {donut ? <DonutChart parts={parts} format={format} totalLabel={t(`spend.metric.${metric}`)} /> : null}
      <BarList parts={parts} format={format} />
      {onOpen === undefined ? null : (
        <Inline gap="1" wrap role="group" aria-label={t('spend.charts.drill', { name: title })}>
          {rows.slice(0, DRILL_BUTTONS_MAX).map((row) => (
            <Button
              key={row.key}
              size="sm"
              variant="ghost"
              icon="filter"
              onClick={() => {
                onOpen(row);
              }}
            >
              {asCopy(row.label)}
            </Button>
          ))}
        </Inline>
      )}
    </Stack>
  );
}

export function Breakdown({ state, size = 'md', description, ...props }: BreakdownProps) {
  const t = useCopy();
  return (
    <Tile title={props.title} description={description} size={size} headingLevel={3}>
      <StateView<readonly SpendRow[]>
        state={state}
        label={props.title}
        errorTitle={t('spend.charts.errorTitle', { name: props.title })}
        isEmpty={(rows) => rows.length === 0}
        empty={{ title: t('spend.charts.nothing') }}
      >
        {(rows) => <Body rows={rows} {...props} />}
      </StateView>
    </Tile>
  );
}
