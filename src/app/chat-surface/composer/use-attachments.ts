/**
 * Files on a draft (CAPABILITIES.chat.attachments): each one uploads as soon as it is added (`ApiClient.upload`,
 * chunked inside api.worker; progress per chunk), can be removed (which cancels its upload) or retried after a
 * failure. Images get a local preview (an object URL of the picked file, revoked when it leaves). Sending waits
 * until every file has uploaded; after an accepted send the composer clears them.
 *
 * Component state, not persisted: files are not kept across reloads or conversations, and uploads still running
 * when the composer goes away are cancelled.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiErrorBody, Attachment } from '../../../api/contract/index.ts';
import type { UploadHandle } from '../../../api/index.ts';
import { useServices } from '../../services.ts';
import { LOCALE } from '../../../copy/index.ts';
import { uuidv7 } from '../../../lib/uuid.ts';

/** File types the drop area accepts (anything else is refused with a reason). */
export const ATTACHMENT_ACCEPT: readonly string[] = ['image/*', 'application/pdf', 'text/plain', '.md', '.csv'];
/** Largest file accepted (the server enforces its own limit too). */
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;

const megabytes = new Intl.NumberFormat(LOCALE, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 });

/** A file size limit in whole megabytes ("20 MB"), in the catalog locale. */
export function formatMegabytes(bytes: number): string {
  return megabytes.format(bytes / (1024 * 1024));
}

export interface DraftFile {
  readonly key: string;
  readonly file: File;
  /** Images: a local preview of the picked file. */
  readonly previewSrc: string | undefined;
  /** 0…1 while uploading; undefined once done or failed. */
  readonly progress: number | undefined;
  readonly attachment: Attachment | null;
  readonly error: ApiErrorBody | null;
}

export interface DraftFiles {
  readonly files: readonly DraftFile[];
  /** Every file uploaded (true when there are none). */
  readonly ready: boolean;
  /** The uploaded files, in the order they were added. */
  readonly attachments: readonly Attachment[];
  add(files: readonly File[]): void;
  remove(key: string): void;
  retry(key: string): void;
  /** Forgets every file (after a send was accepted); nothing is cancelled. */
  clear(): void;
}

export function useDraftFiles(conversationId: string | undefined): DraftFiles {
  const { api } = useServices();
  const [files, setFiles] = useState<readonly DraftFile[]>([]);
  const uploads = useRef(new Map<string, UploadHandle>());
  const previews = useRef(new Map<string, string>());

  const patch = useCallback((key: string, change: Partial<DraftFile>) => {
    setFiles((current) => current.map((entry) => (entry.key === key ? { ...entry, ...change } : entry)));
  }, []);

  const start = useCallback(
    (key: string, file: File) => {
      const handle = api.upload(file, {
        ...(conversationId === undefined ? {} : { conversationId }),
        onProgress: ({ loadedBytes, totalBytes }) => {
          patch(key, { progress: totalBytes > 0 ? Math.min(0.99, loadedBytes / totalBytes) : 0 });
        },
      });
      uploads.current.set(key, handle);
      void handle.done.then((outcome) => {
        if (uploads.current.get(key) !== handle) return;
        uploads.current.delete(key);
        if (outcome.kind === 'completed') patch(key, { progress: undefined, attachment: outcome.attachment });
        else if (outcome.kind === 'error') patch(key, { progress: undefined, error: outcome.error });
      });
    },
    [api, conversationId, patch],
  );

  const add = useCallback(
    (picked: readonly File[]) => {
      const added = picked.map((file): DraftFile => {
        const key = uuidv7();
        const previewSrc = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
        if (previewSrc !== undefined) previews.current.set(key, previewSrc);
        return { key, file, previewSrc, progress: 0, attachment: null, error: null };
      });
      setFiles((current) => [...current, ...added]);
      for (const entry of added) start(entry.key, entry.file);
    },
    [start],
  );

  const forget = useCallback((key: string) => {
    uploads.current.get(key)?.cancel();
    uploads.current.delete(key);
    const preview = previews.current.get(key);
    if (preview !== undefined) URL.revokeObjectURL(preview);
    previews.current.delete(key);
  }, []);

  const remove = useCallback(
    (key: string) => {
      forget(key);
      setFiles((current) => current.filter((entry) => entry.key !== key));
    },
    [forget],
  );

  const retry = useCallback(
    (key: string) => {
      const entry = files.find((candidate) => candidate.key === key);
      if (!entry) return;
      patch(key, { progress: 0, error: null });
      start(key, entry.file);
    },
    [files, patch, start],
  );

  const clear = useCallback(() => {
    for (const preview of previews.current.values()) URL.revokeObjectURL(preview);
    previews.current.clear();
    uploads.current.clear();
    setFiles([]);
  }, []);

  // Leaving: running uploads stop and previews are released.
  useEffect(() => {
    const running = uploads.current;
    const local = previews.current;
    return () => {
      for (const handle of running.values()) handle.cancel();
      running.clear();
      for (const preview of local.values()) URL.revokeObjectURL(preview);
      local.clear();
    };
  }, []);

  const attachments = files.flatMap((entry) => (entry.attachment ? [entry.attachment] : []));
  return {
    files,
    ready: attachments.length === files.length,
    attachments,
    add,
    remove,
    retry,
    clear,
  };
}
