/**
 * Archived and Trash on the projects page (design notes 2026-12-02 § C; re-typed from cc/chat-lifecycle
 * 8a615776a): the person's put-away sessions across projects and their projectless chats (`listCodeShelf`), folded
 * away until opened (nothing is asked of the server before that).
 *
 *  - Archived: each with where it lived and when it was archived; Unarchive brings it back to its lists.
 *  - Trash: each with when it goes for good (30 days after it was deleted); Restore brings it back as it was, Delete
 *    forever and Empty trash purge it now (asked first: that cannot be undone). What the memory learned stays.
 * Four states through StateView.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeShelf, CodeShelfEntry } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Button,
  Disclosure,
  Heading,
  Inline,
  ListRow,
  RowList,
  SegmentedControl,
  Stack,
  StateView,
  useConfirm,
  useToast,
} from '@cuckcode/ui';
import { shelfKey, useShelfRefresh } from './use-session-lifecycle.ts';

export function ShelfSection() {
  const t = useCopy();
  return (
    <Stack gap="2">
      <Heading level={2}>{t('code.shelf.title')}</Heading>
      <Disclosure showLabel={t('code.shelf.show')} hideLabel={t('code.shelf.hide')} lazy>
        <ShelfLists />
      </Disclosure>
    </Stack>
  );
}

export function ShelfLists() {
  const t = useCopy();
  const { api } = useServices();
  const [shelf, setShelf] = useState<CodeShelf>('archived');
  const query = useQuery({
    queryKey: shelfKey(shelf),
    queryFn: ({ signal }) => api.listCodeShelf({ shelf }, { signal }),
  });
  const refresh = useShelfRefresh();
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = (work: () => Promise<unknown>, projectId?: string): void => {
    setBusy(true);
    work()
      .then(
        () => {
          refresh(projectId);
        },
        () => {
          toast.show({ title: t('code.shelf.failed'), tone: 'danger' });
        },
      )
      .finally(() => {
        setBusy(false);
      });
  };
  // A session's title and its project's name are the person's own text, shown as they are.
  const titleOf = (entry: CodeShelfEntry): string =>
    entry.session.title === '' ? t('code.agent.sessions.untitled') : entry.session.title;
  const purge = async (entry: CodeShelfEntry): Promise<void> => {
    const asked = await confirm({
      title: t('code.shelf.deleteForeverTitle', { title: titleOf(entry) }),
      description: t('code.shelf.deleteForeverDescription'),
      confirmLabel: t('code.shelf.deleteForever'),
      tone: 'danger',
    });
    if (asked) run(() => api.purgeCodeSession(entry.session.id));
  };
  const empty = async (): Promise<void> => {
    const asked = await confirm({
      title: t('code.shelf.emptyTrashTitle'),
      description: t('code.shelf.emptyTrashDescription'),
      confirmLabel: t('code.shelf.emptyTrash'),
      tone: 'danger',
    });
    if (asked) run(() => api.emptyCodeTrash());
  };
  const state = toAsyncState(query, () => void query.refetch());
  const label = shelf === 'trash' ? t('code.shelf.trash') : t('code.shelf.archived');
  return (
    <Stack gap="2">
      <Inline gap="2" align="center" justify="between" wrap>
        <SegmentedControl
          label={t('code.shelf.which')}
          value={shelf}
          options={[
            { value: 'archived', label: t('code.shelf.archived'), icon: 'archive' },
            { value: 'trash', label: t('code.shelf.trash'), icon: 'trash' },
          ]}
          onChange={setShelf}
        />
        {shelf === 'trash' && (query.data?.entries.length ?? 0) > 0 ? (
          <Button variant="ghost" size="sm" icon="trash" disabled={busy} onClick={() => void empty()}>
            {t('code.shelf.emptyTrash')}
          </Button>
        ) : null}
      </Inline>
      <StateView
        state={state}
        label={label}
        errorTitle={t('code.shelf.errorTitle')}
        isEmpty={(list) => list.entries.length === 0}
        empty={
          shelf === 'trash'
            ? { title: t('code.shelf.emptyTrashList'), description: t('code.shelf.emptyTrashHint'), icon: 'trash' }
            : { title: t('code.shelf.emptyArchived'), description: t('code.shelf.emptyArchivedHint'), icon: 'archive' }
        }
      >
        {(list) => (
          <RowList label={label}>
            {list.entries.map((entry) => {
              const title = titleOf(entry);
              const id = entry.session.id;
              return (
                <ListRow
                  key={id}
                  title={title}
                  description={entry.projectName ?? t('code.shelf.noProject')}
                  meta={
                    entry.purgeAt === null
                      ? [{ id: 'archived', label: t('code.shelf.archivedOn'), time: entry.session.archivedAt ?? '' }]
                      : [{ id: 'purge', label: t('code.shelf.purgesOn'), time: entry.purgeAt }]
                  }
                  trailing={
                    entry.purgeAt === null ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="undo"
                        disabled={busy}
                        onClick={() => {
                          run(() => api.updateCodeSession(id, { archived: false }), entry.session.projectId);
                        }}
                      >
                        {t('code.shelf.unarchive')}
                      </Button>
                    ) : (
                      <Inline gap="1">
                        <Button
                          variant="secondary"
                          size="sm"
                          icon="undo"
                          disabled={busy}
                          onClick={() => {
                            run(() => api.restoreCodeSession(id), entry.session.projectId);
                          }}
                        >
                          {t('code.shelf.restore')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="trash"
                          disabled={busy}
                          onClick={() => void purge(entry)}
                        >
                          {t('code.shelf.deleteForever')}
                        </Button>
                      </Inline>
                    )
                  }
                />
              );
            })}
          </RowList>
        )}
      </StateView>
    </Stack>
  );
}
