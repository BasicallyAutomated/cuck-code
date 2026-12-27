/**
 * Shared memory's list, one component for three screens (docs/design/DESIGN.md › Shared memory › Screens):
 *   - `mine`: My memories, what is remembered about the person and what was learned from them;
 *   - `project`: one project's notes (every member of it reads them);
 *   - `machine`: one machine's notes (the Machines page), with the profile written from them (what it is, how it is
 *     reached, its quirks: what the fixed block and the machine tools read for it);
 *   - `all`: the Memory module, the app's memories: every note, about the person, a project, a machine or the whole
 *     app, filtered by its words, kind and where it applies. The app is local (no accounts), so this is the local
 *     owner's view of everything the app remembers; the server still decides what each row may do.
 * Tabs split Notes from Pinned (always kept in mind: they ride every turn, and the list says when some do not fit the
 * budget), Waiting for review (below the confidence threshold: kept apart until someone publishes them) and History
 * (superseded). Every state is drawn (loading, error with retry, empty, populated), and every action asks the
 * server, which decides who may edit; the actions only reflect `canEdit`.
 *
 * Long lists stay quick: the words are searched once typing pauses (./MemoryFilters.tsx) while the previous page
 * stays on screen, and each row is a memo MemoryRow with one More menu (History, Pin, Edit, Forget; Publish and
 * Reject stay on a row waiting for review), so a keystroke or a new page re-renders the rows that changed.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { memo, useCallback, useDeferredValue, useMemo, useState } from 'react';
import type {
  ListSharedMemoriesQuery,
  SharedMemory,
  SharedMemoryAnchorKind,
  SharedMemoryKind,
  SharedMemoryPage,
  SharedMemoryStatus,
} from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import {
  ActionBar,
  Badge,
  Callout,
  FieldsDialog,
  IconButton,
  ListRow,
  Menu,
  RowList,
  Stack,
  StateView,
  Tabs,
  useAnnounce,
  useConfirm,
  type ActionSpec,
  type IconName,
  type MenuItemSpec,
  type TabSpec,
} from '@cuckcode/ui';
import { MemoryFilters } from './MemoryFilters.tsx';
import { MemoryHistory } from './MemoryHistory.tsx';
import { sharedMemoriesQuery, useMemoryAction } from './MemoryNotesData.ts';

export type MemoryNotesMode = 'mine' | 'project' | 'machine' | 'all';
type Tab = 'notes' | 'pinned' | 'review' | 'history';

const TAB_STATUS: Readonly<Record<Tab, SharedMemoryStatus>> = {
  notes: 'published',
  pinned: 'published',
  review: 'review',
  history: 'superseded',
};
/** The ids of the edit dialog's fields start with this, and the add dialog's with the second. */
const FIELD_PREFIX = 'memory-notes';
const ADD_FIELD_PREFIX = 'memory-notes-add';

export interface MemoryNotesProps {
  readonly mode: MemoryNotesMode;
  /** For `project`: the project whose notes show. */
  readonly projectId?: string;
  /** For `machine`: the machine whose notes and profile show. */
  readonly machineId?: string;
}

function baseQuery(
  mode: MemoryNotesMode,
  projectId: string | undefined,
  machineId: string | undefined,
): ListSharedMemoriesQuery {
  if (mode === 'mine') return { scope: 'mine' };
  if (mode === 'project' && projectId !== undefined) return { anchorKind: 'project', anchorId: projectId };
  if (mode === 'machine' && machineId !== undefined) return { anchorKind: 'machine', anchorId: machineId };
  return {};
}

/** Where a note added from this list goes: the person, the project or the machine the list is about. */
function addScope(
  mode: MemoryNotesMode,
  projectId: string | undefined,
  machineId: string | undefined,
): { scope: 'person' } | { scope: 'project'; projectId: string } | { scope: 'machine'; machineId: string } {
  if (mode === 'project' && projectId !== undefined) return { scope: 'project', projectId };
  if (mode === 'machine' && machineId !== undefined) return { scope: 'machine', machineId };
  return { scope: 'person' };
}

export function MemoryNotes({ mode, projectId, machineId }: MemoryNotesProps) {
  const t = useCopy();
  const { api } = useServices();
  const announce = useAnnounce();
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>('notes');
  const [kind, setKind] = useState<SharedMemoryKind | undefined>(undefined);
  const [anchor, setAnchor] = useState<SharedMemoryAnchorKind | undefined>(undefined);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<SharedMemory | null>(null);
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<SharedMemory | null>(null);
  const words = useDeferredValue(text);
  const query: ListSharedMemoriesQuery = useMemo(
    () => ({
      ...baseQuery(mode, projectId, machineId),
      status: TAB_STATUS[tab],
      ...(tab === 'pinned' ? { pinned: true } : {}),
      ...(kind === undefined ? {} : { kind }),
      ...(mode === 'all' && anchor !== undefined ? { anchorKind: anchor } : {}),
      ...(words.trim() === '' ? {} : { q: words.trim() }),
    }),
    [mode, projectId, machineId, tab, kind, anchor, words],
  );
  // The page for the old words stays on screen while the new one loads (no empty flash per search).
  const list = useQuery({ ...sharedMemoriesQuery(api, query), placeholderData: keepPreviousData });
  const act = useMemoryAction((action) => {
    if (action.kind === 'edit') setEditing(null);
    if (action.kind === 'create') setAdding(false);
    announce(
      action.kind === 'pin'
        ? t(action.pinned ? 'memory.notes.done.pin' : 'memory.notes.done.unpin')
        : t(`memory.notes.done.${action.kind}`),
    );
  });
  const { refetch } = list;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const { mutate } = act;
  const onAct = useCallback(
    (kind: RowAction, memory: SharedMemory) => {
      switch (kind) {
        case 'history':
          setViewing(memory);
          return;
        case 'edit':
          setEditing(memory);
          return;
        case 'pin':
          mutate({ kind: 'pin', id: memory.id, pinned: !memory.pinned });
          return;
        case 'publish':
        case 'reject':
          mutate({ kind, id: memory.id });
          return;
        case 'forget':
          void confirm({
            title: t('memory.forgetConfirm.title'),
            description: t('memory.forgetConfirm.description'),
            confirmLabel: t('memory.forgetConfirm.confirm'),
            tone: 'danger',
          }).then((yes) => {
            if (yes) mutate({ kind: 'forget', id: memory.id });
          });
      }
    },
    [mutate, confirm, t],
  );

  const body = (
    <Stack gap="3">
      {/* A note can be added by hand, about the person or the project (overnight 2026-11-19: no screen could). */}
      {(mode === 'project' && projectId === undefined) || (mode === 'machine' && machineId === undefined) ? null : (
        <ActionBar
          label={t('memory.notes.actions')}
          actions={[
            {
              id: 'add',
              label: t('memory.notes.add'),
              icon: 'plus',
              onSelect: () => {
                setAdding(true);
              },
            },
          ]}
        />
      )}
      {/* Every list can be searched: Lab › Memory (mode `mine`) had no search box (overnight 2026-11-19). */}
      <MemoryFilters
        text={text}
        kind={kind}
        anchor={anchor}
        onText={setText}
        onKind={setKind}
        {...(mode === 'all' ? { onAnchor: setAnchor } : {})}
      />
      {/* Pins that do not fit the fixed block are said, never silently dropped (the oldest pins ride first). */}
      {list.data !== undefined && list.data.pins.inBlock < list.data.pins.pinned ? (
        <Callout tone="warning" title={t('memory.notes.pinsOver.title')}>
          {t('memory.notes.pinsOver.description', {
            over: String(list.data.pins.pinned - list.data.pins.inBlock),
            pinned: String(list.data.pins.pinned),
          })}
        </Callout>
      ) : null}
      {mode === 'machine' && list.data !== undefined ? (
        <Callout tone="neutral" title={t('memory.notes.profile.title')}>
          {list.data.profile ?? t('memory.notes.profile.none')}
        </Callout>
      ) : null}
      <StateView
        state={toAsyncState({ status: list.status, data: list.data, error: list.error }, retry)}
        label={t(`memory.notes.region.${mode}`)}
        isEmpty={(data: SharedMemoryPage) => data.memories.length === 0}
        empty={{
          icon: 'memory',
          title: t(`memory.notes.empty.${tab}.title`),
          description: t(`memory.notes.empty.${tab}.description`),
        }}
        errorTitle={t('memory.notes.errorTitle')}
      >
        {(data) => (
          <RowList label={t(`memory.notes.list.${tab}`)} isEmpty={false}>
            {data.memories.map((memory) => (
              <MemoryRow key={memory.id} memory={memory} showAnchor={mode === 'all'} onAct={onAct} />
            ))}
          </RowList>
        )}
      </StateView>
    </Stack>
  );

  const counts = list.data?.counts;
  const tabs: TabSpec<Tab>[] = [
    { value: 'notes', label: t('memory.notes.tabs.notes'), panel: tab === 'notes' ? body : null },
    {
      value: 'pinned',
      label: t('memory.notes.tabs.pinned'),
      ...(list.data === undefined
        ? {}
        : {
            badge: list.data.pins.pinned,
            badgeLabel: t('settings.memory.pinnedCount', { count: list.data.pins.pinned }),
          }),
      panel: tab === 'pinned' ? body : null,
    },
    {
      value: 'review',
      label: t('memory.notes.tabs.review'),
      ...(counts === undefined
        ? {}
        : { badge: counts.review, badgeLabel: t('settings.memory.reviewCount', { count: counts.review }) }),
      panel: tab === 'review' ? body : null,
    },
    { value: 'history', label: t('memory.notes.tabs.history'), panel: tab === 'history' ? body : null },
  ];

  return (
    <>
      <Tabs<Tab> label={t(`memory.notes.region.${mode}`)} value={tab} tabs={tabs} onChange={setTab} />
      {editing === null ? null : (
        <>
          <FieldsDialog<'text'>
            key={editing.id}
            idPrefix={FIELD_PREFIX}
            title={t('memory.dialog.title')}
            submitLabel={t('memory.dialog.save')}
            fields={[
              { key: 'text', label: t('memory.dialog.textLabel'), required: t('memory.dialog.textRequired'), rows: 3 },
            ]}
            initial={{ text: editing.text }}
            pending={act.isPending}
            onSubmit={(values) => {
              act.mutate({ kind: 'edit', id: editing.id, text: values.text.trim() });
            }}
            onClose={() => {
              setEditing(null);
            }}
          />
        </>
      )}
      {adding ? (
        <FieldsDialog<'text'>
          idPrefix={ADD_FIELD_PREFIX}
          title={t('memory.dialog.addTitle')}
          submitLabel={t('memory.dialog.add')}
          fields={[
            { key: 'text', label: t('memory.dialog.textLabel'), required: t('memory.dialog.textRequired'), rows: 3 },
          ]}
          initial={{ text: '' }}
          pending={act.isPending}
          onSubmit={(values) => {
            act.mutate({ kind: 'create', text: values.text.trim(), ...addScope(mode, projectId, machineId) });
          }}
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
      {viewing === null ? null : (
        <MemoryHistory
          memory={viewing}
          onClose={() => {
            setViewing(null);
          }}
        />
      )}
    </>
  );
}

type RowAction = 'history' | 'pin' | 'edit' | 'forget' | 'publish' | 'reject';

const excerptOf = (text: string): string => (text.length > 48 ? `${text.slice(0, 48).trimEnd()}…` : text);

interface MemoryRowProps {
  readonly memory: SharedMemory;
  /** The full list says where each note applies. */
  readonly showAnchor: boolean;
  readonly onAct: (action: RowAction, memory: SharedMemory) => void;
}

/**
 * A row is drawn again only when what it shows changed: a new page (another search, filter or tab) brings new objects
 * for the same notes, and those rows stay as they are.
 */
const sameRow = (before: MemoryRowProps, after: MemoryRowProps): boolean =>
  before.showAnchor === after.showAnchor &&
  before.onAct === after.onAct &&
  (before.memory === after.memory ||
    (before.memory.id === after.memory.id &&
      before.memory.updatedAt === after.memory.updatedAt &&
      before.memory.text === after.memory.text &&
      before.memory.status === after.memory.status &&
      before.memory.pinned === after.memory.pinned &&
      before.memory.canEdit === after.memory.canEdit &&
      before.memory.kind === after.memory.kind &&
      before.memory.sourceKind === after.memory.sourceKind &&
      before.memory.anchor.kind === after.memory.anchor.kind &&
      before.memory.confidence === after.memory.confidence));

/** One note: its text, kind and source, and its actions (one More menu; Publish and Reject on a note to review). */
const MemoryRow = memo(function MemoryRow({ memory, showAnchor, onAct }: MemoryRowProps) {
  const t = useCopy();
  const excerpt = excerptOf(memory.text);
  const item = (id: RowAction, label: CopyText, icon: IconName) => ({
    id,
    label,
    icon,
    onSelect: () => {
      onAct(id, memory);
    },
  });
  const menu: MenuItemSpec[] = [item('history', t('settings.memory.row.history'), 'history')];
  if (memory.canEdit && memory.status === 'published') {
    menu.push(
      item('pin', memory.pinned ? t('settings.memory.row.unpin') : t('settings.memory.row.pin'), 'pin'),
      item('edit', t('settings.memory.row.edit'), 'edit'),
    );
  }
  if (memory.canEdit) menu.push({ ...item('forget', t('settings.memory.row.forget'), 'trash'), danger: true });
  const review: ActionSpec[] =
    memory.canEdit && memory.status === 'review'
      ? [
          {
            id: 'publish',
            label: t('memory.notes.publish', { excerpt }),
            icon: 'check',
            iconOnly: true,
            onSelect: () => {
              onAct('publish', memory);
            },
          },
          {
            id: 'reject',
            label: t('memory.notes.reject', { excerpt }),
            icon: 'close',
            iconOnly: true,
            onSelect: () => {
              onAct('reject', memory);
            },
          },
        ]
      : [];
  return (
    <ListRow
      title={memory.text}
      badges={
        <>
          <Badge>{t(`memory.notes.kinds.${memory.kind}`)}</Badge>
          {showAnchor ? <Badge>{t(`memory.notes.anchors.${memory.anchor.kind}`)}</Badge> : null}
          {memory.pinned ? <Badge tone="accent">{t('memory.notes.pinned')}</Badge> : null}
        </>
      }
      meta={[
        { id: 'updated', label: t('memory.notes.updated'), time: memory.updatedAt },
        { id: 'source', label: t(`memory.notes.sources.${memory.sourceKind}`) },
        ...(memory.status === 'review'
          ? [
              {
                id: 'confidence',
                label: t('memory.notes.confidence', { percent: String(Math.round(memory.confidence * 100)) }),
              },
            ]
          : []),
      ]}
      trailing={
        <>
          {review.length === 0 ? null : <ActionBar label={t('memory.notes.actions')} align="end" actions={review} />}
          <RowMenu label={t('settings.memory.row.more', { excerpt })} items={menu} />
        </>
      }
    />
  );
}, sameRow);

/**
 * A row's More menu, built when it is first pressed: until then the row holds a plain button, so a page of rows costs
 * a button each, not a menu each. Pressed, the menu takes its place already open, and keeps it from then on.
 */
function RowMenu({ label, items }: { readonly label: CopyText; readonly items: readonly MenuItemSpec[] }) {
  const [armed, setArmed] = useState(false);
  if (armed) return <Menu label={label} icon="more" align="end" items={items} defaultOpen />;
  return (
    <IconButton
      icon="more"
      label={label}
      variant="ghost"
      aria-haspopup="menu"
      onClick={() => {
        setArmed(true);
      }}
    />
  );
}
