/**
 * The file tree's uploads: files (from the Upload dialog or a drop) put into a folder of the project, through the
 * workspace backend's `uploadFile` (the chunked uploads, then the server places the bytes). Before any byte is sent:
 * a file over the one upload limit (Settings › Uploads and imports) is refused, and the names already in their folders are collected and asked about
 * once (Replace, Keep both, Skip: `conflict`, settled by `resolveConflict`); a name the listing missed (a long
 * folder's later page, or one made meanwhile) comes back `conflict` from the server and is asked about after the batch. Then the files go two at a time, each a
 * FileStatusList row with its progress until it is placed; a failure stays with its reason and Remove. When the batch
 * ends the tree refreshes, the outcome is announced, and a single new file opens in the editor.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ApiErrorBody, CodeUploadConflictChoice } from '../../../../api/contract/index.ts';
import { formatCount, formatList, pluralForm, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { formatBytes, useToast, type FileStatusItem, type MenuItemSpec } from '@cuckcode/ui';
import type { CodeWorkspaceBackend, WorkspaceUpload } from '@cuckcode/ui/code';
import type { DroppedFile } from './dropped.ts';
import { joinPath, parentPath } from './names.ts';
import { overUploadLimit, useUploadMaxBytes } from '../upload-limits/use-upload-limit.ts';

/** How many files upload at once. */
const AT_ONCE = 2;

interface Row {
  readonly key: string;
  readonly path: string;
  readonly file: File;
  readonly progress: number;
  readonly error: CopyText | null;
}

/** The names a batch would overwrite, waiting for the person's choice. */
export interface UploadConflict {
  readonly folder: string;
  readonly names: readonly string[];
}

interface Options {
  readonly backend: CodeWorkspaceBackend;
  readonly refresh: (paths: readonly string[]) => void;
  readonly openFile: (path: string) => void;
}

let nextKey = 0;

/**
 * A project's uploads, kept with its workspace backend (it lives while the project is open), never with the Files
 * panel (2026-12-20): the panel's unmount
 * used to cancel every upload in flight (a side panel switched, a phone opening a file) and delete it with no word.
 * Now leaving the panel leaves them going, the panel shows them again when it opens, and only Cancel stops one.
 */
interface UploadStore {
  rows: readonly Row[];
  readonly handles: Map<string, WorkspaceUpload>;
  readonly listeners: Set<() => void>;
}

const stores = new WeakMap<CodeWorkspaceBackend, UploadStore>();

function storeOf(backend: CodeWorkspaceBackend): UploadStore {
  let store = stores.get(backend);
  if (store === undefined) {
    store = { rows: [], handles: new Map(), listeners: new Set() };
    stores.set(backend, store);
  }
  return store;
}

function updateRows(store: UploadStore, change: (rows: readonly Row[]) => readonly Row[]): void {
  store.rows = change(store.rows);
  for (const listener of store.listeners) listener();
}

/** The words for a refused upload (the server's message is for developers). */
function reasonOf(t: ReturnType<typeof useCopy>, error: ApiErrorBody): CopyText {
  switch (error.code) {
    case 'conflict':
      return t('code.explorer.upload.existsNow');
    case 'forbidden':
      return t('code.explorer.forbidden');
    case 'validation':
      return t('code.explorer.upload.refused');
    default:
      return t(`errors.code.${error.code}`);
  }
}

export function useTreeUploads({ backend, refresh, openFile }: Options) {
  const t = useCopy();
  const toast = useToast();
  // The one upload limit (Settings › Uploads and imports); 0 none, null not known yet (the server then decides).
  const maxBytes = useUploadMaxBytes();
  const store = storeOf(backend);
  const rows = useSyncExternalStore(
    useCallback(
      (listener: () => void) => {
        store.listeners.add(listener);
        return () => {
          store.listeners.delete(listener);
        };
      },
      [store],
    ),
    () => store.rows,
  );
  const setRows = useCallback(
    (change: (rows: readonly Row[]) => readonly Row[]) => {
      updateRows(store, change);
    },
    [store],
  );
  const [conflict, setConflict] = useState<UploadConflict | null>(null);
  const answer = useRef<((choice: CodeUploadConflictChoice | null) => void) | null>(null);
  const { handles } = store;

  // Leaving the panel cancels nothing (see UploadStore): only a question it was asking is closed, unanswered.
  useEffect(
    () => () => {
      answer.current?.(null);
    },
    [],
  );

  const patch = useCallback(
    (key: string, change: Partial<Row>) => {
      setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
    },
    [setRows],
  );
  const drop = useCallback(
    (key: string) => {
      handles.get(key)?.cancel();
      handles.delete(key);
      setRows((current) => current.filter((row) => row.key !== key));
    },
    [handles, setRows],
  );

  /** The paths among `paths` already taken, read from their folders' listings (a missing folder takes none). */
  const takenAmong = useCallback(
    async (paths: readonly string[]): Promise<Set<string>> => {
      const folders = [...new Set(paths.map(parentPath))];
      const taken = new Set<string>();
      await Promise.all(
        folders.map(async (folder) => {
          const listing = await backend.listDir(folder === '.' ? undefined : folder).catch(() => null);
          for (const entry of listing?.entries ?? []) taken.add(entry.path);
        }),
      );
      return new Set(paths.filter((path) => taken.has(path)));
    },
    [backend],
  );

  const resolveConflict = useCallback((choice: CodeUploadConflictChoice | null) => {
    setConflict(null);
    const settle = answer.current;
    answer.current = null;
    settle?.(choice);
  }, []);

  const upload = backend.uploadFile;
  const start = useCallback(
    async (folder: string, files: readonly DroppedFile[]): Promise<void> => {
      if (upload === undefined || files.length === 0) return;
      const tooBig = files.filter((item) => overUploadLimit(item.file.size, maxBytes));
      if (tooBig.length > 0 && maxBytes !== null) {
        toast.show({
          title: t(`code.explorer.upload.tooBig.${pluralForm(tooBig.length)}`, {
            count: formatCount(tooBig.length),
            limit: formatBytes(maxBytes),
          }),
          description: t('code.explorer.upload.tooBigList', { names: formatList(tooBig.map((item) => item.path)) }),
          tone: 'danger',
        });
      }
      const wanted = files
        .filter((item) => !overUploadLimit(item.file.size, maxBytes))
        .map((item) => ({ path: joinPath(folder, item.path), file: item.file }));
      if (wanted.length === 0) return;
      const taken = await takenAmong(wanted.map((item) => item.path));
      let choice: CodeUploadConflictChoice = 'ask';
      if (taken.size > 0) {
        const picked = await new Promise<CodeUploadConflictChoice | null>((resolve) => {
          answer.current = resolve;
          setConflict({ folder, names: [...taken] });
        });
        // Closed without a choice: nothing of this batch is sent.
        if (picked === null) return;
        choice = picked;
      }
      const batch = wanted.flatMap((item) => {
        if (taken.has(item.path) && choice === 'skip') return [];
        nextKey += 1;
        return [{ key: `tree-upload-${String(nextKey)}`, ...item, onConflict: taken.has(item.path) ? choice : 'ask' }];
      });
      setRows((current) => [...current, ...batch.map((item) => ({ ...item, progress: 0, error: null }))]);

      const placed: string[] = [];
      let failed = 0;
      let skipped = wanted.length - batch.length;
      /** Sends `items` two at a time; answers the ones the server found taken after all (the listing missed them). */
      const sendAll = async (items: readonly (typeof batch)[number][]) => {
        const late: (typeof batch)[number][] = [];
        const queue = [...items];
        const worker = async (): Promise<void> => {
          for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
            const handle = upload(item.file, { path: item.path, onConflict: item.onConflict }, (progress) => {
              patch(item.key, { progress });
            });
            handles.set(item.key, handle);
            const outcome = await handle.done.catch((error: unknown) => ({
              kind: 'error' as const,
              error: toApiErrorBody(error),
            }));
            handles.delete(item.key);
            if (outcome.kind === 'cancelled') continue;
            if (outcome.kind === 'error') {
              if (outcome.error.code === 'conflict' && item.onConflict === 'ask') late.push(item);
              else failed += 1;
              patch(item.key, { error: reasonOf(t, outcome.error) });
              continue;
            }
            if (outcome.placed.outcome !== 'skipped') placed.push(outcome.placed.path);
            setRows((current) => current.filter((row) => row.key !== item.key));
          }
        };
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
        return late;
      };
      const late = await sendAll(batch);
      if (late.length > 0) {
        // Taken after all (the folder listing was a page, or out of date): asked now, for just those.
        const picked = await new Promise<CodeUploadConflictChoice | null>((resolve) => {
          answer.current = resolve;
          setConflict({ folder, names: late.map((item) => item.path) });
        });
        if (picked === null) failed += late.length;
        else if (picked === 'skip') {
          skipped += late.length;
          for (const item of late) drop(item.key);
        } else {
          for (const item of late) patch(item.key, { error: null, progress: 0 });
          const again = await sendAll(late.map((item) => ({ ...item, onConflict: picked })));
          failed += again.length;
        }
      }

      if (placed.length > 0) refresh(placed);
      const where = folder === '.' ? t('code.explorer.root') : folder;
      const skippedLine =
        skipped > 0
          ? { description: t(`code.explorer.upload.skipped.${pluralForm(skipped)}`, { count: formatCount(skipped) }) }
          : {};
      if (placed.length > 0) {
        toast.show({
          title: t(`code.explorer.upload.done.${pluralForm(placed.length)}`, {
            count: formatCount(placed.length),
            folder: where,
          }),
          ...skippedLine,
          tone: failed > 0 ? 'warning' : 'success',
        });
      } else if (skipped > 0 && failed === 0) {
        toast.show({ title: t('code.explorer.upload.nothing'), ...skippedLine, tone: 'neutral' });
      }
      if (failed > 0) {
        toast.show({
          title: t(`code.explorer.upload.failed.${pluralForm(failed)}`, { count: formatCount(failed) }),
          description: t('code.explorer.upload.failedHint'),
          tone: 'danger',
        });
      }
      // One file put in on its own: it is what the person wants to look at next.
      const only = placed[0];
      if (wanted.length === 1 && only !== undefined) openFile(only);
    },
    [drop, handles, maxBytes, openFile, patch, refresh, setRows, t, takenAmong, toast, upload],
  );

  const items: readonly FileStatusItem[] = rows.map((row) => {
    const actions: readonly MenuItemSpec[] = [
      {
        id: 'remove',
        label: row.error === null ? t('code.explorer.upload.cancel') : t('code.explorer.upload.remove'),
        icon: 'close',
        onSelect: () => {
          drop(row.key);
        },
      },
    ];
    return {
      id: row.key,
      name: row.path,
      mimeType: row.file.type,
      sizeBytes: row.file.size,
      status:
        row.error !== null
          ? { tone: 'danger', label: row.error }
          : { tone: 'accent', label: t('code.explorer.upload.uploading'), progress: row.progress },
      actions,
    };
  });

  return { available: upload !== undefined, start, items, conflict, resolveConflict };
}
