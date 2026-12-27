/**
 * The editor's document model — THE seam for collaborative editing (Wave 5G): the Code tab reads and writes open
 * files only through `CodeDocumentModel` (and the `useCodeDocument` hook over it). This implementation keeps each
 * open file's text here, loads it from the workspace backend, saves it against its etag (a stale one is a
 * conflict, never a silent overwrite), reloads files that changed on disk while they have no unsaved edits, and
 * keeps the language server's copy in sync (`code.lsp.open` / `change` / `close`, debounced).
 *
 * To make the editor multiplayer, implement `CodeDocumentModel` over a shared document per path (a Yjs `Y.Text` in
 * a room keyed `('code-file', projectId + path)`): `edit` applies to the shared text, `subscribe` fires on remote
 * updates too, `save` stays a write of the merged text. Nothing else in the tab changes
 * (docs/coding-architecture.md › Seams for multiplayer).
 */
import type { ApiErrorBody } from '../../../api/contract/index.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { toApiErrorBody } from '../../../app/shell/index.ts';

/** Debounce before an edit is sent to the language server. */
export const LSP_CHANGE_DELAY_MS = 300;

export interface CodeDocumentState {
  readonly path: string;
  readonly status: 'loading' | 'ready' | 'error';
  /** The text in the editor. */
  readonly value: string;
  /** The text as last loaded or saved (`value !== saved`: unsaved changes). */
  readonly saved: string;
  readonly etag: string | null;
  readonly binary: boolean;
  /** The file's size in bytes, as last loaded. */
  readonly size: number;
  readonly saving: boolean;
  /** The file changed on disk while it had unsaved edits: reload or overwrite. */
  readonly conflict: boolean;
  readonly error: ApiErrorBody | null;
}

export interface CodeDocumentModel {
  get(path: string): CodeDocumentState | undefined;
  /** Fires on every change of that document (loads, edits, saves, remote updates). */
  subscribe(path: string, listener: () => void): () => void;
  /** Loads the document unless it is open already. */
  open(path: string): void;
  edit(path: string, value: string): void;
  /** Writes the editor's text against the etag it was loaded with; `overwrite` writes over a conflict. */
  save(path: string, options?: { readonly overwrite?: boolean }): Promise<void>;
  /** Drops unsaved edits and loads the file again. */
  reload(path: string): Promise<void>;
  close(path: string): void;
  /** Files changed outside the editor: clean documents reload, dirty ones are marked in conflict. */
  externalChange(paths: readonly string[]): void;
  dispose(): void;
}

export const isDirty = (document: CodeDocumentState | undefined): boolean =>
  document?.status === 'ready' && document.value !== document.saved;

export function createDocumentModel(backend: CodeWorkspaceBackend): CodeDocumentModel {
  const documents = new Map<string, CodeDocumentState>();
  const listeners = new Map<string, Set<() => void>>();
  const versions = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const loads = new Map<string, AbortController>();
  const language = backend.language;

  const set = (path: string, next: CodeDocumentState): void => {
    documents.set(path, next);
    for (const listener of listeners.get(path) ?? []) listener();
  };

  const load = async (path: string, keepValue = false): Promise<void> => {
    loads.get(path)?.abort();
    const controller = new AbortController();
    loads.set(path, controller);
    const before = documents.get(path);
    if (!keepValue) {
      set(path, {
        path,
        status: before?.status === 'ready' ? 'ready' : 'loading',
        value: before?.value ?? '',
        saved: before?.saved ?? '',
        etag: before?.etag ?? null,
        binary: before?.binary ?? false,
        size: before?.size ?? 0,
        saving: false,
        conflict: false,
        error: null,
      });
    }
    try {
      const file = await backend.readFile(path, controller.signal);
      if (controller.signal.aborted || !documents.has(path)) return;
      set(path, {
        path,
        status: 'ready',
        value: file.content,
        saved: file.content,
        etag: file.etag,
        binary: file.binary,
        size: file.size,
        saving: false,
        conflict: false,
        error: null,
      });
      const version = (versions.get(path) ?? 0) + 1;
      versions.set(path, version);
      if (language) {
        if (version === 1) language.open(path, file.content, version);
        else language.change(path, file.content, version);
      }
    } catch (error) {
      if (controller.signal.aborted || !documents.has(path)) return;
      const current = documents.get(path);
      if (current) set(path, { ...current, status: 'error', error: toApiErrorBody(error) });
    } finally {
      if (loads.get(path) === controller) loads.delete(path);
    }
  };

  const syncLanguage = (path: string): void => {
    if (!language) return;
    clearTimeout(timers.get(path));
    timers.set(
      path,
      setTimeout(() => {
        timers.delete(path);
        const document = documents.get(path);
        if (!document) return;
        const version = (versions.get(path) ?? 0) + 1;
        versions.set(path, version);
        language.change(path, document.value, version);
      }, LSP_CHANGE_DELAY_MS),
    );
  };

  return {
    get: (path) => documents.get(path),
    subscribe(path, listener) {
      let set = listeners.get(path);
      if (!set) {
        set = new Set();
        listeners.set(path, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    open(path) {
      if (documents.has(path)) return;
      set(path, {
        path,
        status: 'loading',
        value: '',
        saved: '',
        etag: null,
        binary: false,
        size: 0,
        saving: false,
        conflict: false,
        error: null,
      });
      void load(path, true);
    },
    edit(path, value) {
      const document = documents.get(path);
      if (document?.status !== 'ready' || document.value === value) return;
      set(path, { ...document, value });
      syncLanguage(path);
    },
    async save(path, options = {}) {
      const document = documents.get(path);
      if (document?.status !== 'ready' || document.saving) return;
      if (document.conflict && options.overwrite !== true) return;
      set(path, { ...document, saving: true });
      try {
        const latest = options.overwrite === true ? await backend.readFile(path) : null;
        const written = await backend.writeFile({
          path,
          content: document.value,
          baseEtag: latest?.etag ?? document.etag,
        });
        const current = documents.get(path);
        if (!current) return;
        set(path, { ...current, saved: document.value, etag: written.etag, saving: false, conflict: false });
      } catch (error) {
        const current = documents.get(path);
        if (!current) return;
        const body = toApiErrorBody(error);
        set(path, { ...current, saving: false, conflict: body.code === 'conflict' || current.conflict });
        throw error;
      }
    },
    reload: (path) => load(path),
    close(path) {
      loads.get(path)?.abort();
      clearTimeout(timers.get(path));
      timers.delete(path);
      if (documents.delete(path) && language && (versions.get(path) ?? 0) > 0) language.close(path);
      versions.delete(path);
      for (const listener of listeners.get(path) ?? []) listener();
    },
    externalChange(paths) {
      const touched = paths.length === 0 ? [...documents.keys()] : paths.filter((path) => documents.has(path));
      for (const path of touched) {
        const document = documents.get(path);
        if (!document || document.saving) continue;
        if (!isDirty(document)) {
          void load(path);
          continue;
        }
        // Unsaved edits: a conflict only if the file really is another version (our own save echoes back too).
        void backend.readFile(path).then(
          (file) => {
            const current = documents.get(path);
            if (current && file.etag !== current.etag) set(path, { ...current, conflict: true });
          },
          () => undefined,
        );
      }
    },
    dispose() {
      for (const controller of loads.values()) controller.abort();
      for (const timer of timers.values()) clearTimeout(timer);
      if (language) for (const path of documents.keys()) language.close(path);
      documents.clear();
      loads.clear();
      timers.clear();
    },
  };
}
