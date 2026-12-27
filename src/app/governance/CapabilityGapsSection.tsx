/**
 * Settings › Missing tools (was the admin console's, L.11): the tools the agents needed and did not have, most
 * reported first, with the latest weekly summary above them. Read only: nothing here files or answers a report. The
 * text is what an agent wrote (redacted when it was stored) and is shown as data. Four states through StateView.
 */
import { useCallback } from 'react';
import type { CapabilityGapsReport } from '../../api/contract/index.ts';
import { formatCalendarDate, formatCount, formatDate, pluralForm, toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  DescriptionList,
  SectionHeader,
  Stack,
  StateView,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Text,
} from '@cuckcode/ui';
import { useCapabilityGaps } from './use-capability-gaps.ts';

export function CapabilityGapsSection() {
  const t = useCopy();
  const query = useCapabilityGaps();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="6">
      <Text>{t('governance.capabilityGaps.intro')}</Text>
      <StateView<CapabilityGapsReport>
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('governance.capabilityGaps.regionLabel')}
        errorTitle={t('governance.capabilityGaps.errorTitle')}
        isEmpty={(report) => report.gaps.length === 0}
        empty={{
          illustration: 'empty',
          title: t('governance.capabilityGaps.empty.title'),
          description: t('governance.capabilityGaps.empty.description'),
        }}
      >
        {(report) => (
          <Stack gap="6">
            {report.summary === null ? (
              <Text>{t('governance.capabilityGaps.noSummary')}</Text>
            ) : (
              <Stack gap="2">
                <SectionHeader
                  title={t('governance.capabilityGaps.summary.title', {
                    date: formatCalendarDate(report.summary.weekStart),
                  })}
                  level={4}
                />
                <DescriptionList
                  label={t('governance.capabilityGaps.summary.label')}
                  layout="properties"
                  items={[
                    {
                      id: 'distinct',
                      term: t('governance.capabilityGaps.summary.distinct'),
                      details: formatCount(report.summary.distinctGaps),
                    },
                    {
                      id: 'new',
                      term: t('governance.capabilityGaps.summary.new'),
                      details: formatCount(report.summary.newGaps),
                    },
                    {
                      id: 'people',
                      term: t('governance.capabilityGaps.summary.people'),
                      details: formatCount(report.summary.people),
                    },
                    {
                      id: 'reports',
                      term: t('governance.capabilityGaps.summary.reports'),
                      details: formatCount(report.summary.reports),
                    },
                  ]}
                />
              </Stack>
            )}
            <Table label={t('governance.capabilityGaps.tableLabel')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('governance.capabilityGaps.columns.wanted')}</TableCell>
                  <TableCell>{t('governance.capabilityGaps.columns.blockedBy')}</TableCell>
                  <TableCell align="end">{t('governance.capabilityGaps.columns.reports')}</TableCell>
                  <TableCell>{t('governance.capabilityGaps.columns.lastSeen')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {report.gaps.map((gap) => (
                  <TableRow key={gap.id}>
                    <TableCell header>{gap.wanted}</TableCell>
                    <TableCell>{gap.blockedBy}</TableCell>
                    <TableCell align="end">{formatCount(gap.reports)}</TableCell>
                    <TableCell>{formatDate(gap.lastSeenAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Text>
              {t(`governance.capabilityGaps.people.${pluralForm(report.people)}`, {
                count: formatCount(report.people),
              })}
            </Text>
          </Stack>
        )}
      </StateView>
    </Stack>
  );
}

/** The settings dialog's section (src/app/shell/settings-sections.ts). */
export function Component() {
  return <CapabilityGapsSection />;
}
