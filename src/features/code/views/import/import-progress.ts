/**
 * An import's live progress (A2d.1): the server's `code.import.updated` names the job each time it moves on, and the
 * job is read again at once; a resync reads it again too. The poll (./import-queries.ts) stays the fallback for a
 * server or a mock that sends no events.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { ApiClient } from '../../../../api/index.ts';
import { importKey } from './import-queries.ts';

export function useImportProgress(api: ApiClient, importId: string): void {
  const client = useQueryClient();
  useEffect(
    () =>
      api.subscribe((event) => {
        if ((event.type === 'code.import.updated' && event.importId === importId) || event.type === 'realtime.resync') {
          void client.invalidateQueries({ queryKey: importKey(importId) });
        }
      }),
    [api, client, importId],
  );
}
