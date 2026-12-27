/**
 * Admin › Governance › Costs (A4b.11): for a month, each feature's spend (the sum of its sessions'), its sessions,
 * machine time beside the dollars (and in dollars only at the organisation's rate), and what ran outside any session.
 * Unpriced calls are counted beside the dollars, never shown as $0. Four states through StateView.
 */
import { useCallback } from 'react';
import type { CostReport, FeatureCost, SpendFigures } from '../../api/contract/index.ts';
import { formatCount, pluralForm, toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Disclosure,
  Link,
  Stack,
  StateView,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Text,
} from '@cuckcode/ui';
import { spendPath } from '../spend/link.ts';
import { formatUsd, useCosts } from './use-governance.ts';

type T = ReturnType<typeof useCopy>;

function SpendCells({ figures }: { readonly figures: SpendFigures }) {
  const t = useCopy();
  return (
    <>
      <TableCell align="end">{formatCount(figures.calls)}</TableCell>
      <TableCell align="end">
        <Stack gap="0">
          <Text size="sm">{figures.costUsd === null ? t('governance.noPrice') : formatUsd(figures.costUsd)}</Text>
          {figures.unpricedCalls === 0 ? null : (
            <Text size="xs" tone="warning">
              {t(`governance.unpriced.${pluralForm(figures.unpricedCalls)}`, {
                count: formatCount(figures.unpricedCalls),
              })}
            </Text>
          )}
        </Stack>
      </TableCell>
      <TableCell align="end">{t('governance.minutes', { count: formatCount(figures.machineMinutes) })}</TableCell>
      <TableCell align="end">
        {figures.machineCostUsd === null ? t('governance.costs.timeOnly') : formatUsd(figures.machineCostUsd)}
      </TableCell>
    </>
  );
}

const featureName = (t: T, feature: FeatureCost) =>
  feature.taskId === null ? t('governance.costs.noTask') : t('governance.costs.task', { id: feature.taskId });

function FeatureRow({ feature }: { readonly feature: FeatureCost }) {
  const t = useCopy();
  const name = featureName(t, feature);
  return (
    <TableRow>
      <TableCell header>{name}</TableCell>
      <TableCell>
        <Disclosure showLabel={t('governance.costs.showSessions')} hideLabel={t('governance.costs.hideSessions')} lazy>
          <Stack gap="1" as="ul">
            {feature.sessions.map((session) => (
              <li key={session.sessionId}>
                <Text size="sm">
                  {session.title === '' ? t('governance.costs.untitled') : session.title} ·{' '}
                  {session.costUsd === null ? t('governance.noPrice') : formatUsd(session.costUsd)} ·{' '}
                  {t('governance.minutes', { count: formatCount(session.machineMinutes) })}
                </Text>
              </li>
            ))}
          </Stack>
        </Disclosure>
        <Text size="xs" tone="subtle">
          {t(`governance.costs.sessionsCount.${pluralForm(feature.sessions.length)}`, {
            count: formatCount(feature.sessions.length),
          })}
        </Text>
      </TableCell>
      <SpendCells figures={feature} />
    </TableRow>
  );
}

function Report({ report }: { readonly report: CostReport }) {
  const t = useCopy();
  return (
    <Table label={t('governance.costs.tableLabel', { period: report.period })}>
      <TableHead>
        <TableRow>
          <TableCell>{t('governance.costs.columns.feature')}</TableCell>
          <TableCell>{t('governance.costs.columns.sessions')}</TableCell>
          <TableCell align="end">{t('governance.costs.columns.calls')}</TableCell>
          <TableCell align="end">{t('governance.costs.columns.cost')}</TableCell>
          <TableCell align="end">{t('governance.costs.columns.machine')}</TableCell>
          <TableCell align="end">{t('governance.costs.columns.machineCost')}</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {report.features.map((feature) => (
          <FeatureRow key={`${feature.taskId ?? ''}:${feature.projectId ?? ''}`} feature={feature} />
        ))}
        <TableRow>
          <TableCell header>{t('governance.costs.outside')}</TableCell>
          <TableCell>{''}</TableCell>
          <SpendCells figures={report.outsideSessions} />
        </TableRow>
      </TableBody>
    </Table>
  );
}

export function CostsPanel({ period }: { readonly period: string }) {
  const t = useCopy();
  const query = useCosts(period);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const spending = spendPath();
  return (
    <Stack gap="4">
      <Text>{t('governance.costs.intro')}</Text>
      {spending === null ? null : (
        <Text size="sm">
          <Link to={spending}>{t('spend.open')}</Link>
        </Text>
      )}
      <StateView<CostReport>
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('governance.costs.regionLabel')}
        errorTitle={t('governance.costs.errorTitle')}
        isEmpty={(report) =>
          report.features.length === 0 &&
          report.outsideSessions.calls === 0 &&
          report.outsideSessions.machineMinutes === 0
        }
        empty={{
          illustration: 'empty',
          title: t('governance.costs.empty.title'),
          description: t('governance.costs.empty.description'),
        }}
      >
        {(report) => <Report report={report} />}
      </StateView>
    </Stack>
  );
}
