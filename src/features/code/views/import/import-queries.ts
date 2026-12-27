/** Legacy import's server state: one job, polled while it runs (its live progress). */
import { queryOptions } from '@tanstack/react-query';
import type { CodeImportJob } from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

/** How often a running job is read again. */
export const IMPORT_POLL_MS = 1_000;

export const importKey = (importId: string) => [...CODE_QUERY_KEY, 'import', importId] as const;

const running = (job: CodeImportJob | undefined) => job?.status === 'queued' || job?.status === 'running';

export function importQuery(api: ApiClient, importId: string) {
  return queryOptions({
    queryKey: importKey(importId),
    queryFn: ({ signal }) => api.getCodeImport(importId, { signal }),
    refetchInterval: (query) => (running(query.state.data) ? IMPORT_POLL_MS : false),
  });
}

export const reportKey = (importId: string, itemId: string) => [...importKey(importId), 'report', itemId] as const;

/** One project's import report (read once its import is done; decisions replace it in the cache). */
export function reportQuery(api: ApiClient, importId: string, itemId: string) {
  return queryOptions({
    queryKey: reportKey(importId, itemId),
    queryFn: ({ signal }) => api.getCodeImportReport(importId, itemId, { signal }),
  });
}
