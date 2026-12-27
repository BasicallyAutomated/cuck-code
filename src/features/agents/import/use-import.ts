/**
 * The import flow's state (capability `agents.import`): pick a file → read it in the import worker (./client.ts) →
 * preview and choose → import in batches (`api.importConversations`, IMPORT_BATCH_SIZE at a time, in order) → the
 * summary. A failed batch stops the import with what was done so far; "Import the rest" resumes from that batch.
 * Leaving (closing the dialog, unmounting) aborts a read or an import in flight.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiErrorBody, ImportedConversation, ImportSource } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { readExportFile, type ImportReadFailure, type ImportReadResult, type ReadExportOptions } from './client.ts';

/** Conversations per request: large exports go in several requests (docs/recipes/connect-agent-backends.md). */
export const IMPORT_BATCH_SIZE = 25;

/** The largest export accepted (a `conversations.json` of years of history is tens of megabytes). */
export const IMPORT_MAX_BYTES = 250_000_000;

/**
 * The chat's conversation list (its query key's prefix, `chatKeys.conversations()` in the chat feature): refreshed
 * after an import so the history shows what was added. A plain key, not an import: features never import each other,
 * and invalidating a key nobody holds (no chat tab) does nothing.
 */
const CHAT_CONVERSATIONS_KEY = ['chat', 'conversations'] as const;

/** One previewed conversation; `id` is its place in the file (export ids may repeat in a damaged file). */
export interface ImportRow {
  readonly id: string;
  readonly conversation: ImportedConversation;
}

/** Why the pick step is showing a problem: no file chosen yet, or the chosen one could not be read. */
export type ImportPickFailure = ImportReadFailure | 'no_file';

export type ImportStep =
  | { readonly kind: 'pick'; readonly failure: ImportPickFailure | null }
  | { readonly kind: 'reading' }
  | {
      readonly kind: 'preview';
      readonly source: ImportSource;
      readonly rows: readonly ImportRow[];
      readonly selected: ReadonlySet<string>;
      readonly noneSelected: boolean;
    }
  | {
      readonly kind: 'importing';
      readonly source: ImportSource;
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly kind: 'failed';
      readonly source: ImportSource;
      readonly done: number;
      readonly total: number;
      readonly error: ApiErrorBody;
      readonly rest: readonly ImportedConversation[];
      readonly imported: number;
      readonly skipped: number;
      readonly firstId: string | null;
    }
  | {
      readonly kind: 'done';
      readonly imported: number;
      readonly skipped: number;
      readonly firstId: string | null;
    };

export interface ImportFlow {
  readonly step: ImportStep;
  readonly file: File | null;
  readonly choose: (file: File | null) => void;
  /** Reads the chosen file (or reports that none is chosen). */
  readonly read: () => void;
  readonly setSelected: (selected: ReadonlySet<string>) => void;
  /** Imports the selected conversations (preview), or the rest of a failed import. */
  readonly start: () => void;
  readonly reset: () => void;
}

const PICK: ImportStep = { kind: 'pick', failure: null };

export interface ImportFlowOptions {
  /** Test hook: the worker read (default: ./client.ts). */
  readonly readFile?: (file: Blob, options: ReadExportOptions) => Promise<ImportReadResult>;
}

export function useImportFlow({ readFile = readExportFile }: ImportFlowOptions = {}): ImportFlow {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<ImportStep>(PICK);
  const [file, setFile] = useState<File | null>(null);
  const controller = useRef<AbortController | null>(null);

  const abort = (): void => {
    controller.current?.abort();
    controller.current = null;
  };
  useEffect(() => abort, []);

  const choose = useCallback((next: File | null) => {
    setFile(next);
    setStep(PICK);
  }, []);

  const read = (): void => {
    if (file === null) {
      setStep({ kind: 'pick', failure: 'no_file' });
      return;
    }
    abort();
    const current = new AbortController();
    controller.current = current;
    setStep({ kind: 'reading' });
    readFile(file, { signal: current.signal }).then(
      (result) => {
        if (current.signal.aborted) return;
        if (!result.ok) {
          setStep({ kind: 'pick', failure: result.reason });
          return;
        }
        const rows = result.conversations.map((conversation, index) => ({ id: String(index), conversation }));
        setStep({
          kind: 'preview',
          source: result.source,
          rows,
          selected: new Set(rows.map((row) => row.id)),
          noneSelected: false,
        });
      },
      () => {
        // Aborted: the dialog closed or another file was chosen.
      },
    );
  };

  const setSelected = useCallback((selected: ReadonlySet<string>) => {
    setStep((current) => (current.kind === 'preview' ? { ...current, selected, noneSelected: false } : current));
  }, []);

  const run = async (
    source: ImportSource,
    queue: readonly ImportedConversation[],
    before: {
      readonly imported: number;
      readonly skipped: number;
      readonly firstId: string | null;
      readonly done: number;
      readonly total: number;
    },
    signal: AbortSignal,
  ): Promise<void> => {
    let { imported, skipped, firstId, done } = before;
    const { total } = before;
    for (let offset = 0; offset < queue.length; offset += IMPORT_BATCH_SIZE) {
      const batch = queue.slice(offset, offset + IMPORT_BATCH_SIZE);
      try {
        const result = await api.importConversations({ source, conversations: batch }, { signal });
        imported += result.importedCount;
        skipped += result.skippedCount;
        firstId ??= result.conversationIds[0] ?? null;
        done += batch.length;
        if (!signal.aborted) setStep({ kind: 'importing', source, done, total });
      } catch (error) {
        if (signal.aborted) return;
        setStep({
          kind: 'failed',
          source,
          done,
          total,
          error: toApiErrorBody(error),
          rest: queue.slice(offset),
          imported,
          skipped,
          firstId,
        });
        if (imported > 0) void queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY });
        return;
      }
    }
    if (signal.aborted) return;
    void queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY });
    setStep({ kind: 'done', imported, skipped, firstId });
  };

  const start = (): void => {
    if (step.kind === 'preview') {
      const chosen = step.rows.filter((row) => step.selected.has(row.id)).map((row) => row.conversation);
      if (chosen.length === 0) {
        setStep({ ...step, noneSelected: true });
        return;
      }
      abort();
      const current = new AbortController();
      controller.current = current;
      setStep({ kind: 'importing', source: step.source, done: 0, total: chosen.length });
      void run(
        step.source,
        chosen,
        { imported: 0, skipped: 0, firstId: null, done: 0, total: chosen.length },
        current.signal,
      );
      return;
    }
    if (step.kind === 'failed') {
      abort();
      const current = new AbortController();
      controller.current = current;
      setStep({ kind: 'importing', source: step.source, done: step.done, total: step.total });
      void run(step.source, step.rest, step, current.signal);
    }
  };

  const reset = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setFile(null);
    setStep(PICK);
  }, []);

  return { step, file, choose, read, setSelected, start, reset };
}
