/**
 * FileTree — a project's files as a VirtualTree. Each row: the file-type icon (`fileIconName`, or `iconFor`; folders
 * drawn open while expanded), the name (toned like its git state) and the GitStatusBadge; a symlink leaving the
 * project says so.
 *
 * Keyboard (beyond VirtualTree's): Enter, Space or a click opens a file (`onOpen`) and toggles a folder; F2 renames in
 * place (with `onRename`): a field replaces the name, Enter saves (after `validateName`), Escape cancels, and focus
 * returns to the row either way; Shift+F10 or the Menu key (and a right-click or long press) opens the entry's
 * context menu (`menuItems`), whose items can start a rename too. Expanding a folder that was never listed asks for
 * it (`onLoadChildren`) and shows a loading row until its `children` arrive.
 *
 * A new file or folder (`creating`) is a row of its own at the top of its folder, holding a name field: Enter hands
 * the name to `onCreateCommit`, Escape (or leaving it empty) cancels; the caller checks the name and creates the
 * entry, or sets `creating.error`, which shows under the field. Files dragged over the tree (`onDropFiles`) outline
 * the folder a drop would put them in: a folder row is that folder, a file row its folder, anywhere else the root.
 */
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type {
  FileTreeCreating,
  FileTreeEntry,
  FileTreeProps,
  FileTreeRowActions,
  VirtualTreeHandle,
} from '../../types.ts';
import { ContextMenu } from '../../ContextMenu/ContextMenu.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { FieldInput } from '../../primitives/FieldBase.tsx';
import hidden from '../../primitives/visually-hidden.module.css';
import { fileIconName } from '../file-icons.ts';
import { GIT_STATE_TONES, isDecorated } from '../GitStatusBadge/git-state.ts';
import { GitStatusBadge } from '../GitStatusBadge/GitStatusBadge.tsx';
import { VirtualTree } from '../VirtualTree/VirtualTree.tsx';
import styles from './FileTree.module.css';

const getId = (entry: FileTreeEntry): string => entry.path;
const getLabel = (entry: FileTreeEntry): string => entry.name;
const getChildren = (entry: FileTreeEntry): readonly FileTreeEntry[] | null | undefined =>
  entry.kind === 'dir' ? (entry.children ?? null) : undefined;

/** The id of the row naming a new entry in `parentPath` (a NUL never appears in a real path). */
const draftId = (parentPath: string): string => (parentPath === '.' ? '\u0000new' : `${parentPath}/\u0000new`);

/** The folder holding `path` (`.` for the root). */
function folderOfPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '.' : path.slice(0, slash);
}

/** `entries` with the new entry's row first in its folder (a folder not listed yet holds only that row meanwhile). */
function withDraft(entries: readonly FileTreeEntry[], creating: FileTreeCreating): readonly FileTreeEntry[] {
  const draft: FileTreeEntry = { name: '', path: draftId(creating.parentPath), kind: 'file' };
  if (creating.parentPath === '.') return [draft, ...entries];
  const walk = (level: readonly FileTreeEntry[]): readonly FileTreeEntry[] =>
    level.map((entry) => {
      if (entry.kind !== 'dir') return entry;
      if (entry.path === creating.parentPath) return { ...entry, children: [draft, ...(entry.children ?? [])] };
      if (entry.children === undefined || !creating.parentPath.startsWith(`${entry.path}/`)) return entry;
      return { ...entry, children: walk(entry.children) };
    });
  return walk(entries);
}

/** Whether a drag carries files (a drag of text or a link from the page does not). */
const carriesFiles = (event: DragEvent<HTMLElement>): boolean => [...event.dataTransfer.types].includes('Files');

interface CreateFieldProps {
  readonly creating: FileTreeCreating;
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  readonly onCommit: () => void;
  readonly onCancel: () => void;
}

/**
 * The name field of a new file or folder: focused when it appears, read-only while the entry is being created. Only
 * the person leaves it (a press elsewhere, or Tab): then a name is that name and an empty field cancels. Focus taken
 * by something else (a menu handing it back to the row it opened from, the button that started it) comes back.
 */
function CreateField({ creating, draft, onDraft, onCommit, onCancel }: CreateFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const left = useRef(false);
  const errorId = `${creating.parentPath}\u0000create-error`;
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, [creating.parentPath, creating.kind]);
  useEffect(() => {
    const pressed = (event: PointerEvent): void => {
      const field = input.current;
      if (field !== null && !(event.target instanceof Node && field.contains(event.target))) left.current = true;
    };
    document.addEventListener('pointerdown', pressed, true);
    return () => {
      document.removeEventListener('pointerdown', pressed, true);
    };
  }, []);
  const leave = (): void => {
    if (creating.pending === true) return;
    // Left with a name: that is the name (a desktop file manager's way); left empty: nothing to create.
    if (draft.trim() === '') onCancel();
    else onCommit();
  };
  const folder = creating.parentPath === '.' ? t('ui.code.tree.file.root') : creating.parentPath;
  return (
    <span className={styles['rename']}>
      <FieldInput
        ref={input}
        className={styles['rename-input']}
        value={draft}
        readOnly={creating.pending === true}
        aria-label={
          creating.kind === 'dir'
            ? t('ui.code.tree.file.newFolderLabel', { folder })
            : t('ui.code.tree.file.newFileLabel', { folder })
        }
        aria-invalid={creating.error == null ? undefined : true}
        aria-describedby={creating.error == null ? undefined : errorId}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => {
          onDraft(event.target.value);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') {
            event.preventDefault();
            onCommit();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          } else if (event.key === 'Tab') {
            left.current = true;
          }
        }}
        onClick={(event) => {
          event.stopPropagation();
        }}
        onBlur={(event) => {
          if (left.current) {
            left.current = false;
            leave();
            return;
          }
          const field = event.currentTarget;
          requestAnimationFrame(() => {
            if (field.isConnected) field.focus({ preventScroll: true });
          });
        }}
      />
      {creating.error == null ? null : (
        <span id={errorId} role="alert" className={styles['rename-error']}>
          {creating.error}
        </span>
      )}
    </span>
  );
}

/** The default name check: not empty, no `/`. */
function defaultValidateName(_entry: FileTreeEntry, name: string): CopyText | null {
  if (name.trim() === '') return t('ui.code.tree.file.renameEmpty');
  if (name.includes('/')) return t('ui.code.tree.file.renameSlash');
  return null;
}

/** Every listed entry by path (to find the folders a new expansion opened). */
function indexEntries(entries: readonly FileTreeEntry[]): Map<string, FileTreeEntry> {
  const out = new Map<string, FileTreeEntry>();
  const walk = (level: readonly FileTreeEntry[]): void => {
    for (const entry of level) {
      out.set(entry.path, entry);
      if (entry.children !== undefined) walk(entry.children);
    }
  };
  walk(entries);
  return out;
}

interface Renaming {
  readonly path: string;
  readonly draft: string;
  readonly error: CopyText | null;
}

interface RenameFieldProps {
  readonly entry: FileTreeEntry;
  readonly renaming: Renaming;
  readonly onDraft: (draft: string) => void;
  readonly onCommit: () => void;
  readonly onCancel: () => void;
  /** Focus left the field (a click elsewhere): close it without taking focus back. */
  readonly onDismiss: () => void;
}

/** The name field of a row being renamed: the base name selected (not the extension), like a desktop file manager. */
function RenameField({ entry, renaming, onDraft, onCommit, onCancel, onDismiss }: RenameFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const errorId = `${entry.path}\u0000rename-error`;
  useEffect(() => {
    const element = input.current;
    if (element === null) return;
    element.focus({ preventScroll: true });
    const dot = entry.kind === 'file' ? entry.name.lastIndexOf('.') : -1;
    element.setSelectionRange(0, dot > 0 ? dot : entry.name.length);
  }, [entry]);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // The row must not see these (its keys move focus); the field owns them while it is open.
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      onCommit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  };
  return (
    <span className={styles['rename']}>
      <FieldInput
        ref={input}
        className={styles['rename-input']}
        value={renaming.draft}
        aria-label={t('ui.code.tree.file.renameLabel', { name: entry.name })}
        aria-invalid={renaming.error === null ? undefined : true}
        aria-describedby={renaming.error === null ? undefined : errorId}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => {
          onDraft(event.target.value);
        }}
        onKeyDown={onKeyDown}
        onClick={(event) => {
          event.stopPropagation();
        }}
        onBlur={(event) => {
          // A menu handing focus back to the row it opened from (a rename started from the context menu) is not
          // the user leaving the field: keep it open and take focus back.
          const field = event.currentTarget;
          if (event.relatedTarget !== null && event.relatedTarget === field.closest('[role="treeitem"]')) {
            requestAnimationFrame(() => {
              if (field.isConnected) field.focus({ preventScroll: true });
            });
            return;
          }
          onDismiss();
        }}
      />
      {renaming.error === null ? null : (
        <span id={errorId} role="alert" className={styles['rename-error']}>
          {renaming.error}
        </span>
      )}
    </span>
  );
}

export function FileTree({
  label,
  entries,
  selectedPath = null,
  onOpen,
  expandedPaths,
  defaultExpandedPaths = [],
  onExpandedChange,
  onLoadChildren,
  onRename,
  validateName = defaultValidateName,
  menuItems,
  iconFor,
  creating = null,
  onCreateCommit,
  onCreateCancel,
  onDropFiles,
  ref,
}: FileTreeProps) {
  const tree = useRef<VirtualTreeHandle>(null);
  useImperativeHandle(
    ref,
    () => ({
      scrollToId: (id) => tree.current?.scrollToId(id),
      focusId: (id) => tree.current?.focusId(id),
    }),
    [],
  );
  const [ownExpanded, setOwnExpanded] = useState<readonly string[]>(defaultExpandedPaths);
  const expanded = expandedPaths ?? ownExpanded;
  const expandedSet = useMemo(() => new Set(expanded), [expanded]);
  const byPath = useMemo(() => indexEntries(entries), [entries]);
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const [menuEntry, setMenuEntry] = useState<FileTreeEntry | null>(null);
  const draftRowId = creating === null ? null : draftId(creating.parentPath);
  const shown = useMemo(() => (creating === null ? entries : withDraft(entries, creating)), [entries, creating]);
  // The new entry's name, kept here (the caller hears it on commit); a new `creating` starts empty.
  const [draft, setDraft] = useState({ key: '', text: '' });
  const draftKey = creating === null ? '' : `${creating.parentPath}\u0000${creating.kind}`;
  const draftText = draft.key === draftKey ? draft.text : '';
  const [dropFolder, setDropFolder] = useState<string | null>(null);

  useEffect(() => {
    // The new row scrolled into view (its folder may be far down).
    if (draftRowId !== null) tree.current?.scrollToId(draftRowId);
  }, [draftRowId]);

  const commitCreate = useCallback(() => {
    if (creating === null || creating.pending === true) return;
    const name = draftText.trim();
    if (name === '') onCreateCancel?.();
    else onCreateCommit?.(name);
  }, [creating, draftText, onCreateCancel, onCreateCommit]);

  const cancelCreate = useCallback(() => {
    const back = creating === null || creating.parentPath === '.' ? null : creating.parentPath;
    onCreateCancel?.();
    // Back to the folder the new row was in (after the row has gone).
    if (back !== null) requestAnimationFrame(() => tree.current?.focusId(back));
  }, [creating, onCreateCancel]);

  /** The folder a drop at `target` puts files in: a folder row's own, a file row's folder, else the root. */
  const folderAt = useCallback(
    (target: EventTarget | null): string => {
      const row = target instanceof Element ? target.closest('[data-id]') : null;
      const entry = byPath.get(row?.getAttribute('data-id') ?? '');
      if (entry === undefined) return '.';
      return entry.kind === 'dir' ? entry.path : folderOfPath(entry.path);
    },
    [byPath],
  );

  const setExpanded = useCallback(
    (next: readonly string[]) => {
      if (expandedPaths === undefined) setOwnExpanded(next);
      onExpandedChange?.(next);
      // A folder opened for the first time: ask for its entries.
      if (onLoadChildren === undefined) return;
      for (const path of next) {
        if (expandedSet.has(path)) continue;
        const entry = byPath.get(path);
        if (entry?.kind === 'dir' && entry.children === undefined) onLoadChildren(entry);
      }
    },
    [byPath, expandedPaths, expandedSet, onExpandedChange, onLoadChildren],
  );

  const startRename = useCallback(
    (entry: FileTreeEntry) => {
      if (onRename !== undefined) setRenaming({ path: entry.path, draft: entry.name, error: null });
    },
    [onRename],
  );

  const endRename = useCallback((path: string) => {
    setRenaming(null);
    // Back to the row the field replaced (after the field has gone).
    requestAnimationFrame(() => tree.current?.focusId(path));
  }, []);

  const commitRename = useCallback(() => {
    if (renaming === null) return;
    const entry = byPath.get(renaming.path);
    if (entry === undefined) {
      setRenaming(null);
      return;
    }
    const name = renaming.draft.trim();
    const error = validateName(entry, name);
    if (error !== null) {
      setRenaming({ ...renaming, error });
      return;
    }
    if (name !== entry.name) onRename?.(entry, name);
    endRename(entry.path);
  }, [byPath, endRename, onRename, renaming, validateName]);

  const onSelect = useCallback(
    (entry: FileTreeEntry) => {
      if (renaming?.path === entry.path || entry.path === draftRowId) return;
      if (entry.kind === 'dir') {
        setExpanded(
          expandedSet.has(entry.path) ? expanded.filter((path) => path !== entry.path) : [...expanded, entry.path],
        );
      } else {
        onOpen?.(entry);
      }
    },
    [draftRowId, expanded, expandedSet, onOpen, renaming, setExpanded],
  );

  const onItemKeyDown = useCallback(
    (entry: FileTreeEntry, event: KeyboardEvent<HTMLElement>): boolean => {
      if (entry.path === draftRowId) return false;
      if (event.key === 'F2' && onRename !== undefined && !event.shiftKey) {
        startRename(entry);
        return true;
      }
      return false;
    },
    [draftRowId, onRename, startRename],
  );

  const renderItem = useCallback(
    (entry: FileTreeEntry) => {
      if (creating !== null && entry.path === draftRowId) {
        return (
          <span className={styles['entry']}>
            <span className={styles['icon']}>
              <Icon name={creating.kind === 'dir' ? 'folder' : 'newFile'} size="sm" />
            </span>
            <CreateField
              creating={creating}
              draft={draftText}
              onDraft={(text) => {
                setDraft({ key: draftKey, text });
              }}
              onCommit={commitCreate}
              onCancel={cancelCreate}
            />
          </span>
        );
      }
      const icon =
        iconFor?.(entry) ?? fileIconName({ path: entry.path, kind: entry.kind, open: expandedSet.has(entry.path) });
      const tone = isDecorated(entry.git) ? GIT_STATE_TONES[entry.git] : null;
      return (
        <span
          className={cx(styles['entry'], entry.kind === 'dir' && dropFolder === entry.path && styles['drop'])}
          data-drop-target={entry.kind === 'dir' && dropFolder === entry.path ? '' : undefined}
        >
          <span className={styles['icon']}>
            <Icon name={icon} size="sm" />
          </span>
          {renaming?.path === entry.path ? (
            <RenameField
              entry={entry}
              renaming={renaming}
              onDraft={(draft) => {
                setRenaming({ ...renaming, draft, error: null });
              }}
              onCommit={commitRename}
              onCancel={() => {
                endRename(entry.path);
              }}
              onDismiss={() => {
                setRenaming(null);
              }}
            />
          ) : (
            <span
              className={cx(
                styles['name'],
                tone !== null && styles[tone],
                entry.git === 'deleted' && styles['deleted'],
              )}
            >
              {entry.name}
            </span>
          )}
          {entry.outsideRoot === true ? (
            <span className={styles['outside']}>
              <Icon name="externalLink" size="sm" />
              <span className={hidden['visually-hidden']}>{t('ui.code.tree.file.outsideRoot')}</span>
            </span>
          ) : null}
          {entry.git === null || entry.git === undefined ? null : <GitStatusBadge state={entry.git} />}
        </span>
      );
    },
    [
      cancelCreate,
      commitCreate,
      commitRename,
      creating,
      draftKey,
      draftRowId,
      draftText,
      dropFolder,
      endRename,
      expandedSet,
      iconFor,
      renaming,
    ],
  );

  const actions: FileTreeRowActions | null = useMemo(
    () =>
      menuEntry === null
        ? null
        : {
            startRename: () => {
              startRename(menuEntry);
            },
          },
    [menuEntry, startRename],
  );
  const items = menuEntry === null || actions === null || menuItems === undefined ? [] : menuItems(menuEntry, actions);

  const body = (
    <VirtualTree<FileTreeEntry>
      ref={tree}
      label={label}
      roots={shown}
      getId={getId}
      getLabel={getLabel}
      getChildren={getChildren}
      renderItem={renderItem}
      selectedId={selectedPath}
      onSelect={onSelect}
      expandedIds={expanded}
      onExpandedChange={setExpanded}
      onItemKeyDown={onItemKeyDown}
      onItemContextMenu={(entry) => {
        setMenuEntry(entry.path === draftRowId ? null : entry);
      }}
    />
  );

  const drop =
    onDropFiles === undefined
      ? {}
      : {
          onDragOver: (event: DragEvent<HTMLDivElement>) => {
            if (!carriesFiles(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
            const folder = folderAt(event.target);
            if (folder !== dropFolder) setDropFolder(folder);
          },
          onDragLeave: (event: DragEvent<HTMLDivElement>) => {
            // Out of the tree (not into one of its own rows).
            if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
              setDropFolder(null);
            }
          },
          onDrop: (event: DragEvent<HTMLDivElement>) => {
            if (!carriesFiles(event)) return;
            event.preventDefault();
            setDropFolder(null);
            onDropFiles(folderAt(event.target), event.dataTransfer);
          },
        };

  return (
    <div
      className={cx(styles['file-tree'], dropFolder === '.' && styles['drop-root'])}
      data-ui="file-tree"
      data-drop-target={dropFolder === '.' ? '' : undefined}
      // A right-click off every row (the gap under the last one) is about no entry: the menu of the row
      // right-clicked before must not open there (the row's own handler sets its entry after this).
      onContextMenuCapture={(event) => {
        if (!(event.target instanceof Element && event.target.closest('[role="treeitem"]') !== null))
          setMenuEntry(null);
      }}
      {...drop}
    >
      {menuItems === undefined ? (
        body
      ) : (
        <ContextMenu label={t('ui.code.tree.file.menu', { name: menuEntry?.name ?? '' })} items={items}>
          {body}
        </ContextMenu>
      )}
    </div>
  );
}
