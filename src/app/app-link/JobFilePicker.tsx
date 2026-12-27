/**
 * P.5, the file tree under "Send a file…": the project's own files through the workbench's tree listing
 * (`listCodeTree`, one folder per request, listed when opened). A folder longer than one listing (`truncated`) is read
 * on, page by page, with a "Show more files" button (the listing's own `next` cursor). A file the server would refuse
 * is shown disabled with the reason beside it; the project's data folder is the INSTALL's (`dataFolder`, its configured
 * PROJECT_FOLDER), not the brand's default. A folder opens and closes; every row is a real button, so Tab, Enter and
 * Space work.
 */
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeTreeEntry, Id } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { toApiErrorBody } from '../shell/index.ts';
import { useServices } from '../services.ts';
import { Button, Skeleton, Stack, Text } from '@cuckcode/ui';
import { DATA_FOLDER, jobFileRefusal } from './job-file-rules.ts';

interface Shared {
  readonly projectId: Id;
  readonly dataFolder: string;
  readonly selected: string | null;
  readonly onSelect: (path: string) => void;
  readonly open: readonly string[];
  readonly toggle: (path: string) => void;
}

/** One folder's rows, read a page at a time (`path` '' is the project's root). */
function Folder({ shared, path, depth }: { readonly shared: Shared; readonly path: string; readonly depth: number }) {
  const t = useCopy();
  const { api } = useServices();
  const { projectId, dataFolder, selected, onSelect, open, toggle } = shared;
  const listing = useInfiniteQuery({
    queryKey: ['app-link', 'job-files', projectId, path],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api.listCodeTree(
        projectId,
        { ...(path === '' ? {} : { path }), ...(pageParam > 0 ? { skip: pageParam } : {}) },
        { signal },
      ),
    getNextPageParam: (last) => (last.truncated ? (last.next ?? null) : null),
  });

  if (listing.status === 'pending') return <Skeleton lines={depth === 0 ? 5 : 2} />;
  if (listing.status === 'error' && listing.data === undefined) {
    return (
      <div role="alert">
        <Text>{t('appLink.jobs.files.readFailed')}</Text>
        {depth === 0 ? <Text tone="muted">{toApiErrorBody(listing.error).message}</Text> : null}
        {depth === 0 ? (
          <Button variant="ghost" onClick={() => void listing.refetch()}>
            {t('appLink.jobs.files.retry')}
          </Button>
        ) : null}
      </div>
    );
  }
  const entries: readonly CodeTreeEntry[] = listing.data.pages.flatMap((page) => page.entries);
  if (entries.length === 0) return <Text tone="muted">{t('appLink.jobs.files.emptyFolder')}</Text>;
  return (
    <>
      <Stack
        as="ul"
        gap="1"
        role="list"
        {...(depth === 0 ? { 'aria-label': t('appLink.jobs.files.pickerLabel') } : { paddingInline: '4' as const })}
      >
        {entries.map((entry) => {
          const refusal = jobFileRefusal(entry, dataFolder);
          if (entry.kind === 'dir') {
            const expanded = open.includes(entry.path);
            return (
              <li key={entry.path}>
                <Button
                  variant="ghost"
                  disabled={refusal !== null}
                  aria-label={t(expanded ? 'appLink.jobs.files.closeFolder' : 'appLink.jobs.files.openFolder', {
                    name: entry.name,
                  })}
                  onClick={() => {
                    toggle(entry.path);
                  }}
                >
                  {t('appLink.jobs.files.rowFolder', { name: entry.name })}
                </Button>
                {refusal === null ? null : <Text tone="muted"> {t(refusal)}</Text>}
                {expanded ? <Folder shared={shared} path={entry.path} depth={depth + 1} /> : null}
              </li>
            );
          }
          return (
            <li key={entry.path}>
              <Button
                variant={selected === entry.path ? 'primary' : 'ghost'}
                aria-disabled={refusal !== null}
                aria-pressed={selected === entry.path}
                onClick={() => {
                  if (refusal === null) onSelect(entry.path);
                }}
              >
                {t('appLink.jobs.files.rowFile', { name: entry.name })}
              </Button>
              {refusal === null ? null : <Text tone="muted"> {t(refusal)}</Text>}
            </li>
          );
        })}
      </Stack>
      {listing.isFetchNextPageError ? (
        <div role="alert">
          <Text>{t('appLink.jobs.files.moreFailed')}</Text>
        </div>
      ) : null}
      {listing.hasNextPage ? (
        <Button
          variant="ghost"
          loading={listing.isFetchingNextPage}
          onClick={() => {
            void listing.fetchNextPage();
          }}
        >
          {t('appLink.jobs.files.moreFiles')}
        </Button>
      ) : null}
    </>
  );
}

export function JobFilePicker({
  projectId,
  dataFolder = DATA_FOLDER,
  selected,
  onSelect,
}: {
  readonly projectId: Id;
  /** The install's project data folder (the job's `projectFolder`); the brand's default only until it is known. */
  readonly dataFolder?: string;
  readonly selected: string | null;
  readonly onSelect: (path: string) => void;
}) {
  const t = useCopy();
  const [open, setOpen] = useState<readonly string[]>([]);
  const toggle = (path: string) => {
    setOpen((current) => (current.includes(path) ? current.filter((item) => item !== path) : [...current, path]));
  };
  return (
    <Stack gap="2">
      <Folder shared={{ projectId, dataFolder, selected, onSelect, open, toggle }} path="" depth={0} />
      <Text tone="muted">
        {selected === null ? t('appLink.jobs.files.noneChosen') : t('appLink.jobs.files.chosen', { path: selected })}
      </Text>
    </Stack>
  );
}
