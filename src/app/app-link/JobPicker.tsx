/**
 * P.5's job picker (./ProjectJob.tsx opens it, loaded when opened): a dialog of the jobs the hub's owner may link a
 * project to, searched at the hub, each with its organization; picking one links it.
 */
import { useDeferredValue, useState } from 'react';
import type { AppLinkHubJob } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Badge, Button, Dialog, ListRow, RowList, Stack, StateView, TextField, type MetaItem } from '@cuckcode/ui';
import { toAsyncState } from '../shell/index.ts';
import { useAppLinkJobs } from './use-app-link.ts';

export function JobPicker({
  open,
  projectName,
  current,
  busy,
  onClose,
  onPick,
}: {
  readonly open: boolean;
  readonly projectName: string;
  readonly current: string | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onPick: (job: AppLinkHubJob) => void;
}) {
  const t = useCopy();
  const [search, setSearch] = useState('');
  const asked = useDeferredValue(search.trim());
  const jobs = useAppLinkJobs(asked, open);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('appLink.jobs.pickerTitle', { project: projectName })}
      description={t('appLink.jobs.pickerDescription')}
      size="md"
    >
      <Stack gap="3">
        <TextField
          id="app-link-job-search"
          type="search"
          autoComplete="off"
          label={t('appLink.jobs.search')}
          value={search}
          onChange={setSearch}
        />
        <StateView
          state={toAsyncState(jobs, () => {
            void jobs.refetch();
          })}
          label={t('appLink.jobs.title')}
          errorTitle={t('appLink.jobs.loadFailed')}
        >
          {(data) => (
            <RowList label={t('appLink.jobs.title')} isEmpty={data.jobs.length === 0} empty={t('appLink.jobs.empty')}>
              {data.jobs.map((job) => {
                const meta: MetaItem[] = [
                  { id: 'business', label: t('appLink.jobs.business', { business: job.businessName }) },
                  ...(job.projectManager === null
                    ? []
                    : [{ id: 'pm', label: t('appLink.jobs.manager', { name: job.projectManager.displayName }) }]),
                ];
                const isCurrent = job.id === current;
                const titleId = `app-link-job-${job.businessId}-${job.id}`;
                return (
                  <ListRow
                    key={`${job.businessId}:${job.id}`}
                    title={`${job.code} ${job.title}`}
                    titleId={titleId}
                    meta={meta}
                    badges={
                      job.archived ? (
                        <Badge tone="neutral">{t('appLink.jobs.archived')}</Badge>
                      ) : isCurrent ? (
                        <Badge tone="success">{t('appLink.jobs.current')}</Badge>
                      ) : null
                    }
                    trailing={
                      job.archived || isCurrent ? null : (
                        <Button
                          size="sm"
                          variant="primary"
                          aria-describedby={titleId}
                          loading={busy}
                          onClick={() => {
                            onPick(job);
                          }}
                        >
                          {t('appLink.jobs.choose')}
                        </Button>
                      )
                    }
                  />
                );
              })}
            </RowList>
          )}
        </StateView>
      </Stack>
    </Dialog>
  );
}
