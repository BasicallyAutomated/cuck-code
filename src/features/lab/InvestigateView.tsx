/**
 * The Traces module (was the Lab's Investigate view): the snapshot's headline figures and when it was taken, latency
 * over the day, then recent traces with a search and a status filter (client-side, on the loaded snapshot).
 */
import { useMemo, useState } from 'react';
import type { LabSnapshot, LabTraceStatus } from '../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  EmptyState,
  Inline,
  SegmentedControl,
  Stack,
  StatusIndicator,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Text,
  TextField,
  Tile,
  Widget,
  DashboardGrid,
  formatValue,
  type Tone,
} from '@cuckcode/ui';
import { formatMs, formatTime } from './format.ts';
import styles from './lab.module.css';
import { LabSnapshotPanel } from './LabSnapshotPanel.tsx';

type StatusFilter = 'all' | LabTraceStatus;

const STATUS_TONE: Readonly<Record<LabTraceStatus, Tone>> = { ok: 'success', slow: 'warning', error: 'danger' };

export function InvestigateView({ snapshot }: { readonly snapshot: LabSnapshot }) {
  const t = useCopy();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const { latency, traces } = snapshot.investigate;

  const shown = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return traces.filter(
      (trace) =>
        (status === 'all' || trace.status === status) &&
        (needle === '' ||
          trace.title.toLocaleLowerCase().includes(needle) ||
          trace.model.toLocaleLowerCase().includes(needle)),
    );
  }, [traces, search, status]);

  const count =
    pluralForm(shown.length) === 'one'
      ? t('lab.investigate.shown.one', { count: formatCount(shown.length) })
      : t('lab.investigate.shown.other', { count: formatCount(shown.length) });

  return (
    <Stack gap="4">
      <Widget widget={latency} />
      <Tile title={t('lab.investigate.tracesTitle')} description={t('lab.investigate.tracesDescription')} size="full">
        <Stack gap="4">
          <div className={styles['filters']}>
            <div className={styles['search']}>
              <TextField
                type="search"
                label={t('lab.investigate.search.label')}
                hideLabel
                placeholder={t('lab.investigate.search.placeholder')}
                value={search}
                onChange={setSearch}
              />
            </div>
            <SegmentedControl<StatusFilter>
              label={t('lab.investigate.statusFilter')}
              value={status}
              onChange={setStatus}
              options={[
                { value: 'all', label: t('lab.investigate.filter.all') },
                { value: 'ok', label: t('lab.investigate.filter.ok') },
                { value: 'slow', label: t('lab.investigate.filter.slow') },
                { value: 'error', label: t('lab.investigate.filter.error') },
              ]}
            />
          </div>
          <Inline gap="2">
            <Text size="sm" tone="muted">
              {count}
            </Text>
          </Inline>
          {shown.length === 0 ? (
            <EmptyState
              illustration="noResults"
              title={t('lab.investigate.noMatch.title')}
              description={t('lab.investigate.noMatch.description')}
            />
          ) : (
            <Table label={t('lab.investigate.tracesTable')}>
              <TableHead>
                <TableRow>
                  <TableCell header>{t('lab.investigate.columns.request')}</TableCell>
                  <TableCell header>{t('lab.investigate.columns.model')}</TableCell>
                  <TableCell header>{t('lab.investigate.columns.status')}</TableCell>
                  <TableCell header align="end">
                    {t('lab.investigate.columns.latency')}
                  </TableCell>
                  <TableCell header align="end">
                    {t('lab.investigate.columns.tokens')}
                  </TableCell>
                  <TableCell header>{t('lab.investigate.columns.started')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((trace) => (
                  <TableRow key={trace.id}>
                    <TableCell header>{trace.title}</TableCell>
                    <TableCell>
                      <Text mono size="xs" truncate>
                        {trace.model}
                      </Text>
                    </TableCell>
                    <TableCell>
                      <StatusIndicator tone={STATUS_TONE[trace.status]}>
                        {t(`lab.investigate.status.${trace.status}`)}
                      </StatusIndicator>
                    </TableCell>
                    <TableCell align="end">{formatMs(trace.latencyMs)}</TableCell>
                    <TableCell align="end">{formatValue(trace.tokens, { kind: 'number' })}</TableCell>
                    <TableCell>
                      <Text as="time" dateTime={trace.startedAt} size="sm">
                        {formatTime(trace.startedAt)}
                      </Text>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Stack>
      </Tile>
    </Stack>
  );
}

/** The module's panel: the figures, then the traces (nothing yet: the Lab's empty state). */
export function TracesPanel() {
  const t = useCopy();
  return (
    <LabSnapshotPanel
      label={t('lab.regions.traces')}
      isEmpty={(snapshot) => snapshot.stats.length === 0 && snapshot.investigate.traces.length === 0}
    >
      {(snapshot) => (
        <Stack gap="6">
          <Text size="sm" tone="muted">
            {t('lab.summary', { time: formatTime(snapshot.updatedAt) })}
          </Text>
          {snapshot.stats.length === 0 ? null : (
            <DashboardGrid>
              {snapshot.stats.map((stat) => (
                <Widget key={stat.id} widget={stat} />
              ))}
            </DashboardGrid>
          )}
          <InvestigateView snapshot={snapshot} />
        </Stack>
      )}
    </LabSnapshotPanel>
  );
}
