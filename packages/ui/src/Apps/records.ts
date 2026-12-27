/**
 * What the data-bound blocks (table, list) share: deleting a record — asked first (it cannot be undone), then done
 * through the runtime, announced, and a refusal said in a toast (the record stays on screen, so nothing is lost).
 */
import type { AppCollection, AppDataRecord } from '../contract/app-contract.generated.ts';
import { t } from '../adapters/strings.ts';
import { useAnnounce } from '../Announcer/useAnnounce.ts';
import { useConfirm } from '../ConfirmDialog/useConfirm.ts';
import { useToast } from '../Toast/useToast.ts';
import { useAppRuntime } from './runtime.ts';

/**
 * Deletes a record of `collection` after asking (`name`: how the record reads, for the question); null when the block
 * does not allow it (`allowed`) or the app cannot (the runtime has no `deleteRecord`).
 */
export function useRecordDelete(
  collection: AppCollection | undefined,
  allowed: boolean,
): ((record: AppDataRecord, name: string) => Promise<void>) | null {
  const { deleteRecord } = useAppRuntime();
  const confirm = useConfirm();
  const announce = useAnnounce();
  const toast = useToast();
  if (deleteRecord === null || collection === undefined || !allowed) return null;
  return async (record, name) => {
    const ok = await confirm({
      title: t('ui.apps.records.deleteTitle', { name }),
      description: t('ui.apps.records.deleteDescription'),
      confirmLabel: t('ui.apps.records.delete'),
      tone: 'danger',
    });
    if (!ok) return;
    const result = await deleteRecord(collection.id, record.id);
    if (result.ok) announce(t('ui.apps.records.deleted', { name }));
    else toast.show({ title: t('ui.apps.records.deleteFailed'), description: result.message, tone: 'danger' });
  };
}
