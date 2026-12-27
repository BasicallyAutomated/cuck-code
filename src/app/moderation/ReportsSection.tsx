/**
 * Settings › Your reports (capability `moderation.report`; contributed by src/app/shell/settings-sections.ts): the
 * user's reports, newest first, with their status and, once closed, what was done; paged with Load more.
 */
import { useInfiniteQuery } from '@tanstack/react-query';
import { useCopy } from '../../copy/index.ts';
import { ReportStatusList, StateView } from '@cuckcode/ui';
import { CollectionFooter, formatCount, pluralForm, useCollectionPaging } from '../shell/index.ts';
import { useServices } from '../services.ts';
import { myReportsQuery } from './queries.ts';
import { outcomeWords, reasonWords, targetWords } from './words.ts';

export function ReportsSection() {
  const t = useCopy();
  const { api } = useServices();
  const query = useInfiniteQuery(myReportsQuery(api));
  const paging = useCollectionPaging(query, (added, total) =>
    t(`moderation.settings.reports.loaded.${pluralForm(added)}`, {
      count: formatCount(added),
      total: formatCount(total),
    }),
  );
  return (
    <StateView
      state={paging.state}
      label={t('moderation.settings.reports.regionLabel')}
      errorTitle={t('moderation.settings.reports.errorTitle')}
    >
      {(reports) => (
        <ReportStatusList
          label={t('moderation.settings.reports.label')}
          empty={t('moderation.settings.reports.empty')}
          items={reports.map((report) => ({
            id: report.id,
            title: report.targetLabel,
            kind: targetWords(report.target.kind),
            reason: reasonWords(report.reason),
            status: report.status,
            reportedAt: report.createdAt,
            ...(report.outcome === null ? {} : { outcome: outcomeWords(report.outcome) }),
          }))}
          footer={
            <CollectionFooter
              paging={paging.footer}
              loadMoreLabel={t('moderation.settings.reports.loadMore')}
              errorTitle={t('moderation.settings.reports.loadMoreFailed')}
              endLabel={t('shell.collection.end')}
            />
          }
        />
      )}
    </StateView>
  );
}

export const Component = ReportsSection;
