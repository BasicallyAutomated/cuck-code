/** One note's history (A1b.1 revisions): who changed it, how and when, oldest first. A dialog over the list. */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { SharedMemory, SharedMemoryDetail } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Dialog, ListRow, RowList, StateView } from '@cuckcode/ui';
import { sharedMemoryQuery } from './MemoryNotesData.ts';

export function MemoryHistory({ memory, onClose }: { readonly memory: SharedMemory; readonly onClose: () => void }) {
  const t = useCopy();
  const { api } = useServices();
  const detail = useQuery(sharedMemoryQuery(api, memory.id));
  const { refetch } = detail;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Dialog
      open
      title={t('memory.notes.historyTitle')}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <StateView
        state={toAsyncState({ status: detail.status, data: detail.data, error: detail.error }, retry)}
        label={t('memory.notes.historyTitle')}
        isEmpty={(data: SharedMemoryDetail) => data.revisions.length === 0}
        empty={{
          icon: 'history',
          title: t('memory.notes.noHistory.title'),
          description: t('memory.notes.noHistory.description'),
        }}
        errorTitle={t('memory.notes.errorTitle')}
      >
        {(data) => (
          <RowList label={t('memory.notes.historyTitle')} isEmpty={false}>
            {data.revisions.map((revision) => (
              <ListRow
                key={revision.id}
                title={t(`memory.notes.changes.${revision.change}`)}
                {...(revision.after === null ? {} : { description: revision.after })}
                meta={[
                  { id: 'actor', label: t(`memory.notes.actors.${revision.actorKind}`) },
                  { id: 'at', label: t('memory.notes.updated'), time: revision.at },
                ]}
              />
            ))}
          </RowList>
        )}
      </StateView>
    </Dialog>
  );
}
