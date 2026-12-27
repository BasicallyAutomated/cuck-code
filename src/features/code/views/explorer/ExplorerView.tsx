/**
 * The side bar's Files view (also the phone's): the project's FileTree, each folder listed on first expand, with a
 * toolbar to add to it — New file, New folder, Upload — and the same three on a folder's context menu (right-click,
 * Shift+F10 or a long press), each into that folder; a file's menu opens it, then offers the three into its folder. A new file or folder is named in place in the tree (its rules:
 * ../tree-adds/names.ts); a new file opens in the editor. Upload opens a dialog to choose files; files (and, where the
 * browser lets a page read them, folders) dragged onto the tree go into the folder under the pointer. A host without
 * the backend's `createFolder` or `uploadFile` gets no such button. Data through the workspace backend; visuals from
 * packages/ui/src.
 */
import { useMutation, useQueries, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { CodeTreeEntry } from '../../../../api/contract/index.ts';
import { formatCount, pluralForm, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText, type PlainCopyKey } from '../../../../copy/index.ts';
import {
  EmptyState,
  ErrorState,
  FileStatusList,
  FileTree,
  Skeleton,
  DropOverlay,
  Toolbar,
  useToast,
  type IconName,
  type FileTreeCreating,
  type FileTreeEntry,
  type MenuItemSpec,
  type ToolbarItemSpec,
} from '@cuckcode/ui';
import { previewEntry, useWorkspace } from '../../state/workspace.ts';
import { droppedFiles } from '../tree-adds/dropped.ts';
import { joinPath, newNameProblem, parentPath, type Sibling } from '../tree-adds/names.ts';
import { ConflictDialog, UploadDialog } from '../tree-adds/TreeDialogs.tsx';
import { useTreeUploads } from '../tree-adds/use-tree-uploads.ts';
import styles from './explorer.module.css';

/** A listing's entries as FileTree entries, with the children of the folders listed so far. */
function toTree(
  entries: readonly CodeTreeEntry[],
  listings: ReadonlyMap<string, readonly CodeTreeEntry[]>,
): FileTreeEntry[] {
  return entries.map((entry) => {
    const children = entry.kind === 'dir' ? listings.get(entry.path) : undefined;
    return {
      name: entry.name,
      path: entry.path,
      kind: entry.kind,
      git: entry.git,
      outsideRoot: entry.outsideRoot,
      ...(children === undefined ? {} : { children: toTree(children, listings) }),
    };
  });
}

/** The three additions, in the toolbar's order: the toolbar's words and the folder menu's ("New file here"). */
const ADDS = [
  { id: 'newFile', icon: 'newFile', label: 'code.explorer.newFile.action', menu: 'code.explorer.menu.newFile' },
  {
    id: 'newFolder',
    icon: 'folderPlus',
    label: 'code.explorer.newFolder.action',
    menu: 'code.explorer.menu.newFolder',
  },
  { id: 'upload', icon: 'upload', label: 'code.explorer.upload.action', menu: 'code.explorer.menu.upload' },
] as const satisfies readonly {
  readonly id: string;
  readonly icon: IconName;
  readonly label: PlainCopyKey;
  readonly menu: PlainCopyKey;
}[];

type Add = (typeof ADDS)[number] & { readonly run: () => void };

const siblingsOf = (entries: readonly CodeTreeEntry[] | undefined): readonly Sibling[] =>
  (entries ?? []).map((entry) => ({ name: entry.name, kind: entry.kind }));

export function ExplorerView() {
  const t = useCopy();
  const toast = useToast();
  const { backend, keys, editor, openFile, refresh } = useWorkspace();
  const [expanded, setExpanded] = useState<readonly string[]>([]);
  const [creating, setCreating] = useState<FileTreeCreating | null>(null);
  const [uploadInto, setUploadInto] = useState<string | null>(null);
  const uploads = useTreeUploads({
    backend,
    refresh,
    openFile: (path) => {
      openFile(path);
    },
  });
  const createFolder = backend.createFolder;

  const root = useQuery({ queryKey: keys.tree(''), queryFn: ({ signal }) => backend.listDir(undefined, signal) });
  const folders = useQueries({
    queries: expanded.map((path) => ({
      queryKey: keys.tree(path),
      queryFn: ({ signal }: { readonly signal: AbortSignal }) => backend.listDir(path, signal),
    })),
  });
  const listings = useMemo(() => {
    const map = new Map<string, readonly CodeTreeEntry[]>();
    folders.forEach((folder, index) => {
      const path = expanded[index];
      if (path !== undefined && folder.data) map.set(path, folder.data.entries);
    });
    return map;
  }, [folders, expanded]);
  const active = editor.entries.find((entry) => entry.id === editor.activeId);

  const create = useMutation({
    mutationFn: async (target: { readonly path: string; readonly kind: 'file' | 'dir' }) => {
      if (target.kind === 'file') return backend.writeFile({ path: target.path, content: '', baseEtag: null });
      if (createFolder === undefined) throw new Error('This host cannot make folders.');
      return createFolder({ path: target.path });
    },
    onSuccess: (made, target) => {
      setCreating(null);
      refresh([made.path]);
      if (target.kind === 'file') {
        openFile(made.path);
        toast.show({ title: t('code.explorer.newFile.created', { path: made.path }), tone: 'success' });
      } else {
        toast.show({ title: t('code.explorer.newFolder.created', { path: made.path }), tone: 'success' });
      }
    },
    onError: (error) => {
      const code = toApiErrorBody(error).code;
      const reason: CopyText =
        code === 'conflict'
          ? t('code.explorer.name.taken')
          : code === 'forbidden'
            ? t('code.explorer.forbidden')
            : t(`errors.code.${code}`);
      setCreating((current) => (current === null ? null : { ...current, pending: false, error: reason }));
    },
  });

  /** Starts naming a new entry in `folder` (expanded, so the field shows there). */
  const startCreate = (folder: string, kind: 'file' | 'dir'): void => {
    if (folder !== '.') setExpanded((current) => (current.includes(folder) ? current : [...current, folder]));
    setCreating({ parentPath: folder, kind });
  };

  const commitCreate = (name: string): void => {
    if (creating === null) return;
    const listing = creating.parentPath === '.' ? root.data?.entries : listings.get(creating.parentPath);
    const problem = newNameProblem(name, siblingsOf(listing));
    if (problem !== null) {
      setCreating({ ...creating, error: t(problem) });
      return;
    }
    setCreating({ ...creating, pending: true, error: null });
    create.mutate({ path: joinPath(creating.parentPath, name.trim()), kind: creating.kind });
  };

  /** What can be added to `folder` here (a host without folders or uploads offers fewer). */
  const addsFor = (folder: string): readonly Add[] =>
    ADDS.filter(
      (add) => (add.id !== 'newFolder' || createFolder !== undefined) && (add.id !== 'upload' || uploads.available),
    ).map((add) => ({
      ...add,
      run: () => {
        if (add.id === 'upload') setUploadInto(folder);
        else startCreate(folder, add.id === 'newFolder' ? 'dir' : 'file');
      },
    }));

  /** A folder's menu adds into it; a file's opens it, then adds beside it (into its folder). */
  const menuItems = (entry: FileTreeEntry): readonly MenuItemSpec[] => {
    const adds = addsFor(entry.kind === 'dir' ? entry.path : parentPath(entry.path)).map((add): MenuItemSpec => ({
      id: add.id,
      icon: add.icon,
      label: t(add.menu),
      onSelect: add.run,
    }));
    if (entry.kind === 'dir') return adds;
    return [
      {
        id: 'open',
        icon: 'file',
        label: t('code.explorer.menu.open'),
        onSelect: () => {
          openFile(entry.path);
        },
      },
      // A page opens in the live preview tab (one tab: a later page moves it), inside AutoHUB too (hub API 2.10).
      ...(/\.html?$/i.test(entry.path) && backend.kind === 'server'
        ? [
            {
              id: 'preview',
              icon: 'viewing',
              label: t('code.livePreview.open'),
              onSelect: () => {
                editor.open(previewEntry(entry.path));
              },
            } as const,
          ]
        : []),
      ...(adds.length === 0 ? [] : [{ id: 'adds', separator: true } as const, ...adds]),
    ];
  };

  const toolbar = (
    <Toolbar
      label={t('code.explorer.toolbar')}
      groups={[
        {
          id: 'add',
          label: t('code.explorer.addGroup'),
          items: addsFor('.').map((add): ToolbarItemSpec => ({
            id: add.id,
            icon: add.icon,
            label: t(add.label),
            onClick: add.run,
          })),
        },
      ]}
    />
  );
  const dialogs = (
    <>
      {uploadInto === null ? null : (
        <UploadDialog
          folder={uploadInto}
          onClose={() => {
            setUploadInto(null);
          }}
          onFiles={(files) => {
            const folder = uploadInto;
            setUploadInto(null);
            void uploads.start(
              folder,
              files.map((file) => ({ path: file.name, file })),
            );
          }}
        />
      )}
      {uploads.conflict === null ? null : (
        <ConflictDialog conflict={uploads.conflict} onChoose={uploads.resolveConflict} />
      )}
    </>
  );
  const progress =
    uploads.items.length === 0 ? null : (
      <div className={styles['uploads']}>
        <FileStatusList label={t('code.explorer.upload.list')} items={uploads.items} />
      </div>
    );

  if (root.status === 'pending') return <Skeleton lines={6} />;
  if (root.status === 'error') {
    return (
      <ErrorState
        compact
        title={t('code.explorer.errorTitle')}
        error={toApiErrorBody(root.error)}
        onRetry={() => void root.refetch()}
      />
    );
  }
  const empty = root.data.entries.length === 0 && creating === null;
  return (
    <div className={styles['explorer']}>
      <div className={styles['bar']}>{toolbar}</div>
      {progress}
      {empty ? (
        <DropOverlay
          label={t('code.explorer.upload.dropRoot')}
          disabled={!uploads.available}
          onFiles={(files) => {
            void uploads.start(
              '.',
              files.map((file) => ({ path: file.name, file })),
            );
          }}
        >
          <EmptyState icon="folder" title={t('code.explorer.empty')} description={t('code.explorer.emptyHint')} />
        </DropOverlay>
      ) : (
        <div className={styles['tree']}>
          <FileTree
            label={t('code.explorer.label')}
            entries={toTree(root.data.entries, listings)}
            selectedPath={active?.kind === 'file' ? active.path : null}
            expandedPaths={expanded}
            onExpandedChange={setExpanded}
            onLoadChildren={(entry) => {
              setExpanded((current) => (current.includes(entry.path) ? current : [...current, entry.path]));
            }}
            onOpen={(entry) => {
              if (entry.kind === 'file') openFile(entry.path);
            }}
            menuItems={menuItems}
            creating={creating}
            onCreateCommit={commitCreate}
            onCreateCancel={() => {
              setCreating(null);
            }}
            {...(uploads.available
              ? {
                  onDropFiles: (folder: string, data: DataTransfer) => {
                    void droppedFiles(data).then(({ files, leftOut, gitSkipped }) => {
                      if (gitSkipped > 0) {
                        toast.show({ title: t('code.explorer.upload.gitSkipped'), tone: 'neutral' });
                      }
                      if (leftOut > 0) {
                        toast.show({
                          title: t(`code.explorer.upload.leftOut.${pluralForm(leftOut)}`, {
                            count: formatCount(leftOut),
                          }),
                          tone: 'warning',
                        });
                      }
                      return uploads.start(folder, files);
                    });
                  },
                }
              : {})}
          />
        </div>
      )}
      {dialogs}
    </div>
  );
}
