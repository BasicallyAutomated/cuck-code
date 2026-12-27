/**
 * Files dropped on the desktop app from a file manager, on Linux (src-tauri/src/file_drop.rs).
 *
 * WebKitGTK shows a page a file drag only as `text/uri-list` (data withheld, no `Files`), so the app's drop areas
 * (the Upload dialog, the file tree, the composer…) never saw a file. The window takes the drop instead and tells the
 * page (`app-file-drag` events); this turns it back into the HTML drag the drop areas already handle:
 *  - while the file drag is over the page, each of WebKitGTK's own drag events (dragenter / dragover / dragleave) is
 *    replaced by the same event carrying `Files` (named after the dragged files, empty), so a drop area lights up and
 *    accepts it as for any file drag;
 *  - on the drop, the files' bytes are read from Rust (`read_dropped_file`) and a `drop` with the real `File`s is
 *    dispatched where the pointer was, on the element WebKitGTK's last drag event went to.
 * Nothing changes for a drag that holds no file (text, a link) or a drag inside the page.
 */
import { invoke } from '@tauri-apps/api/core';

/** What src-tauri/src/file_drop.rs tells the page. */
export type FileDrag =
  | { readonly kind: 'enter'; readonly names: readonly string[] }
  | { readonly kind: 'leave' }
  | {
      readonly kind: 'drop';
      readonly id: number;
      readonly files: readonly { readonly name: string; readonly size: number }[];
      readonly skipped: number;
      readonly x: number;
      readonly y: number;
    };

/** Reads one dropped file's bytes (Rust answers only for a file of a drop just made). */
export type ReadDroppedFile = (drop: number, index: number) => Promise<ArrayBuffer>;

const readFromRust: ReadDroppedFile = (drop, index) => invoke<ArrayBuffer>('read_dropped_file', { drop, index });

/** MIME types by extension: `accept` lists match on them, and the webview would have set them for its own drop. */
const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  ts: 'text/plain',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

export function mimeTypeOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : (MIME_BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? '');
}

const DRAG_TYPES = ['dragenter', 'dragover', 'dragleave', 'drop'] as const;

function transferOf(files: readonly File[]): DataTransfer {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  return transfer;
}

/** A drag event about a dragged file the webview will not show: `text/uri-list` without `Files`. */
function withholdsFiles(event: DragEvent): boolean {
  const types = [...(event.dataTransfer?.types ?? [])];
  return types.includes('text/uri-list') && !types.includes('Files');
}

export interface FileDropOptions {
  /** Reads a dropped file's bytes (default: Rust's `read_dropped_file`). */
  readonly read?: ReadDroppedFile;
  /** Hears the code of a file that could not be read (it is left out of the drop). */
  readonly onError?: (code: string) => void;
  /** Whether an event is the webview's own (default: `isTrusted`; the events this dispatches are not). */
  readonly isNative?: (event: Event) => boolean;
}

/** Starts translating the window's file drops into page drops; returns the stop. */
export function installFileDrop(win: Window = window, options: FileDropOptions = {}): () => void {
  const { read = readFromRust, onError = () => undefined, isNative = (event: Event) => event.isTrusted } = options;
  const doc = win.document;
  // Set from Rust's `enter` until the drag leaves or drops: the dragged files' names (placeholders until the drop).
  let dragging: readonly File[] | null = null;
  // Where WebKitGTK's last drag event went: the drop goes there.
  let last: { readonly target: EventTarget; readonly x: number; readonly y: number } | null = null;

  const fire = (
    type: (typeof DRAG_TYPES)[number],
    target: EventTarget,
    files: readonly File[],
    point: { readonly x: number; readonly y: number },
    relatedTarget: EventTarget | null = null,
  ): DragEvent => {
    const event = new DragEvent(type, {
      bubbles: true,
      cancelable: type !== 'dragleave',
      composed: true,
      clientX: point.x,
      clientY: point.y,
      relatedTarget,
      dataTransfer: transferOf(files),
    });
    target.dispatchEvent(event);
    return event;
  };

  const onNativeDrag = (event: DragEvent): void => {
    if (dragging === null || !isNative(event) || !withholdsFiles(event) || event.target === null) return;
    // The page sees the file drag in its place, never the webview's empty one.
    event.stopImmediatePropagation();
    last = { target: event.target, x: event.clientX, y: event.clientY };
    if (event.type === 'drop') {
      event.preventDefault();
      return;
    }
    const type = event.type as (typeof DRAG_TYPES)[number];
    const replaced = fire(type, event.target, dragging, last, event.relatedTarget);
    // A drop area accepted it: the webview shows the copy cursor.
    if (replaced.defaultPrevented) event.preventDefault();
  };

  const drop = async (detail: Extract<FileDrag, { kind: 'drop' }>): Promise<void> => {
    const files: File[] = [];
    for (const [index, file] of detail.files.entries()) {
      try {
        const bytes = await read(detail.id, index);
        files.push(new File([bytes], file.name, { type: mimeTypeOf(file.name) }));
      } catch (error) {
        onError(typeof error === 'string' ? error : 'unreadable');
      }
    }
    if (files.length === 0) return;
    const point = last ?? { x: detail.x, y: detail.y };
    const target = last?.target ?? doc.elementFromPoint(detail.x, detail.y) ?? doc.body;
    // A drop area takes a drop only after a dragover it accepted, as in a browser.
    fire('dragover', target, files, point);
    fire('drop', target, files, point);
  };

  const onFileDrag = (event: Event): void => {
    const detail = (event as CustomEvent<FileDrag>).detail;
    if (detail.kind === 'enter') {
      dragging = detail.names.map((name) => new File([], name, { type: mimeTypeOf(name) }));
    } else if (detail.kind === 'leave') {
      dragging = null;
      last = null;
    } else {
      dragging = null;
      void drop(detail).finally(() => {
        last = null;
      });
    }
  };

  for (const type of DRAG_TYPES) doc.addEventListener(type, onNativeDrag, { capture: true });
  win.addEventListener('app-file-drag', onFileDrag);
  return () => {
    for (const type of DRAG_TYPES) doc.removeEventListener(type, onNativeDrag, { capture: true });
    win.removeEventListener('app-file-drag', onFileDrag);
  };
}
