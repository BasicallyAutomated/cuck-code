/**
 * Admin › Governance › Tiers (A4b.12): for a month, calls, outcomes, success and spend per model tier and role. A
 * call that recorded no tier is counted and listed by itself in a callout, never folded into a tier or shown as zero.
 * Four states through StateView.
 */
import { useCallback } from 'react';
import type { TierReport } from '../../api/contract/index.ts';
import { formatCount, formatDate, pluralForm, toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Callout, Stack, StateView, Table, TableBody, TableCell, TableHead, TableRow, Text } from '@cuckcode/ui';
import { formatUsd, useTiers } from './use-governance.ts';

function Report({ report }: { readonly report: TierReport }) {
  const t = useCopy();
  return (
    <Stack gap="4">
      {report.rows.length === 0 ? null : (
        <Table label={t('governance.tiers.tableLabel', { period: report.period })}>
          <TableHead>
            <TableRow>
              <TableCell>{t('governance.tiers.columns.tier')}</TableCell>
              <TableCell>{t('governance.tiers.columns.role')}</TableCell>
              <TableCell align="end">{t('governance.tiers.columns.calls')}</TableCell>
              <TableCell align="end">{t('governance.tiers.columns.success')}</TableCell>
              <TableCell align="end">{t('governance.tiers.columns.failed')}</TableCell>
              <TableCell align="end">{t('governance.tiers.columns.parked')}</TableCell>
              <TableCell align="end">{t('governance.tiers.columns.cost')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {report.rows.map((row) => (
              <TableRow key={`${row.tier}:${row.role ?? ''}`}>
                <TableCell header>{t(`governance.tiers.tier.${row.tier}`)}</TableCell>
                <TableCell>
                  {row.role === null ? t('governance.tiers.noRole') : t(`aiAccounts.models.roles.${row.role}`)}
                </TableCell>
                <TableCell align="end">{formatCount(row.calls)}</TableCell>
                <TableCell align="end">
                  {t('governance.tiers.successRate', { percent: formatCount(Math.round(row.successRate * 100)) })}
                </TableCell>
                <TableCell align="end">{formatCount(row.failedCalls)}</TableCell>
                <TableCell align="end">{formatCount(row.parkedCalls)}</TableCell>
                <TableCell align="end">
                  <Stack gap="0">
                    <Text size="sm">{row.costUsd === null ? t('governance.noPrice') : formatUsd(row.costUsd)}</Text>
                    {row.unpricedCalls === 0 ? null : (
                      <Text size="xs" tone="warning">
                        {t(`governance.unpriced.${pluralForm(row.unpricedCalls)}`, {
                          count: formatCount(row.unpricedCalls),
                        })}
                      </Text>
                    )}
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {report.untieredCalls === 0 ? (
        <Text size="sm" tone="subtle">
          {t('governance.tiers.noUntiered')}
        </Text>
      ) : (
        <Callout
          tone="warning"
          title={t(`governance.tiers.untieredTitle.${pluralForm(report.untieredCalls)}`, {
            count: formatCount(report.untieredCalls),
          })}
        >
          <Stack gap="1" as="ul">
            {report.untiered.map((row) => (
              <li key={row.id}>
                <Text size="sm">
                  {t('governance.tiers.untieredRow', {
                    date: formatDate(row.at),
                    model: row.modelId ?? t('governance.tiers.unknownModel'),
                    outcome: t(`governance.tiers.outcome.${row.outcome}`),
                  })}
                </Text>
              </li>
            ))}
          </Stack>
        </Callout>
      )}
    </Stack>
  );
}

export function TiersPanel({ period }: { readonly period: string }) {
  const t = useCopy();
  const query = useTiers(period);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="4">
      <Text>{t('governance.tiers.intro')}</Text>
      <StateView<TierReport>
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('governance.tiers.regionLabel')}
        errorTitle={t('governance.tiers.errorTitle')}
        isEmpty={(report) => report.rows.length === 0 && report.untieredCalls === 0}
        empty={{
          illustration: 'empty',
          title: t('governance.tiers.empty.title'),
          description: t('governance.tiers.empty.description'),
        }}
      >
        {(report) => <Report report={report} />}
      </StateView>
    </Stack>
  );
}
