/**
 * The canvas document's draft and how it reaches the server (the Documents tab saves the same way; features do not
 * share code, so this is the canvas's own copy of the rules):
 *
 *  - The draft (title and body) is local state, started from the server's copy; later answers never overwrite it,
 *    so the person's typing always wins on screen.
 *  - A change is saved `delayMs` after typing pauses ("Saving…" from the first keystroke, "Saved" once the server
 *    has exactly what is on screen). One request at a time; edits made meanwhile go in the next one.
 *  - Each save sends the version the draft was written from. `conflict` stops saving and raises `conflict` (the
 *    canvas offers Reload or Overwrite); `network` is "Offline — changes kept" and retries when the browser is back
 *    online (and every `OFFLINE_RETRY_MS` meanwhile); anything else is "Couldn’t save" with Retry.
 *  - `adopt` takes a newer server copy when the draft has nothing unsaved (the assistant's edit arrived); with
 *    unsaved edits it keeps them, and their save meets the conflict.
 *  - Closing the canvas with unsaved edits sends them one last time (unless there is a conflict).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiErrorCode, MarkdownDocument } from '../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import type { DocumentSaveState } from '@cuckcode/ui';

export interface CanvasDraft {
  readonly title: string;
  readonly body: string;
}

export const AUTOSAVE_DELAY_MS = 800;
export const OFFLINE_RETRY_MS = 5_000;

export interface CanvasAutosaveOptions {
  /** The server's copy the draft starts from. */
  readonly initial: MarkdownDocument;
  /** Sends `draft` as an update of `version`; resolves with the server's new copy. */
  readonly save: (draft: CanvasDraft, version: number) => Promise<MarkdownDocument>;
  readonly delayMs?: number;
}

export interface CanvasAutosave {
  readonly draft: CanvasDraft;
  readonly setTitle: (title: string) => void;
  readonly setBody: (body: string) => void;
  readonly saveState: DocumentSaveState;
  /** The server has a newer version than the draft was written from. */
  readonly conflict: boolean;
  /** The version the draft was last saved as (or loaded from). */
  readonly version: number;
  /** Save now (Retry). */
  readonly saveNow: () => void;
  /** A newer server copy: taken when nothing is unsaved (returns whether it was). */
  readonly adopt: (latest: MarkdownDocument) => boolean;
  /** Conflict: drop the draft and take the server's copy. */
  readonly reload: (latest: MarkdownDocument) => void;
  /** Conflict: save the draft over the server's copy (sent as an update of its version). */
  readonly overwrite: (latest: MarkdownDocument) => void;
}

const same = (a: CanvasDraft, b: CanvasDraft): boolean => a.title === b.title && a.body === b.body;
const draftOf = (document: MarkdownDocument): CanvasDraft => ({ title: document.title, body: document.body });

function failureState(code: ApiErrorCode): 'conflict' | 'offline' | 'error' {
  if (code === 'conflict') return 'conflict';
  return code === 'network' ? 'offline' : 'error';
}

export function useCanvasAutosave({
  initial,
  save,
  delayMs = AUTOSAVE_DELAY_MS,
}: CanvasAutosaveOptions): CanvasAutosave {
  const [draft, setDraft] = useState<CanvasDraft>(() => draftOf(initial));
  /** What the server holds, as far as the canvas knows. */
  const [saved, setSaved] = useState<CanvasDraft>(() => draftOf(initial));
  const [version, setVersion] = useState(initial.version);
  const [outcome, setOutcome] = useState<'idle' | 'saving' | 'saved' | 'offline' | 'error'>('idle');
  const [conflict, setConflict] = useState(false);

  // What async work reads: always the latest, never a stale closure.
  const latest = useRef(draft);
  const server = useRef(saved);
  const versionRef = useRef(initial.version);
  const inFlight = useRef(false);
  const blocked = useRef(false);
  const mounted = useRef(true);
  const saveRef = useRef(save);
  const flushRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    saveRef.current = save;
  });

  const accept = useCallback((next: CanvasDraft, nextVersion: number): void => {
    server.current = next;
    versionRef.current = nextVersion;
    setSaved(next);
    setVersion(nextVersion);
  }, []);

  const flush = useCallback((): void => {
    if (inFlight.current || blocked.current) return;
    const sending = latest.current;
    if (same(sending, server.current)) return;
    inFlight.current = true;
    setOutcome('saving');
    saveRef.current(sending, versionRef.current).then(
      (document) => {
        inFlight.current = false;
        if (!mounted.current) {
          // Closed while this save was out: what was typed after it still goes.
          if (!same(latest.current, sending)) {
            void saveRef.current(latest.current, document.version).catch(() => undefined);
          }
          return;
        }
        accept(sending, document.version);
        setOutcome('saved');
        if (!same(latest.current, sending)) flushRef.current();
      },
      (error: unknown) => {
        inFlight.current = false;
        if (!mounted.current) return;
        const failure = failureState(toApiErrorBody(error).code);
        if (failure === 'conflict') {
          blocked.current = true;
          setConflict(true);
          setOutcome('idle');
        } else {
          setOutcome(failure);
        }
      },
    );
  }, [accept]);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  const dirty = !same(draft, saved);

  // The request goes after the pause in typing.
  useEffect(() => {
    latest.current = draft;
    if (conflict || !dirty) return undefined;
    const timer = setTimeout(flush, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [draft, dirty, conflict, delayMs, flush]);

  // Offline: try again when the browser says it is back, and now and then meanwhile.
  useEffect(() => {
    if (outcome !== 'offline') return undefined;
    window.addEventListener('online', flush);
    const timer = setInterval(flush, OFFLINE_RETRY_MS);
    return () => {
      window.removeEventListener('online', flush);
      clearInterval(timer);
    };
  }, [outcome, flush]);

  // Closing: send what is not saved yet (the answer has no one to show it to).
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (!blocked.current && !inFlight.current && !same(latest.current, server.current)) {
        void saveRef.current(latest.current, versionRef.current).catch(() => undefined);
      }
    };
  }, []);

  /** Takes `next` as the draft and the server's copy. */
  const take = useCallback(
    (next: MarkdownDocument): void => {
      const taken = draftOf(next);
      accept(taken, next.version);
      latest.current = taken;
      setDraft(taken);
      setOutcome('idle');
    },
    [accept],
  );

  const resolve = useCallback(
    (next: MarkdownDocument, keep: boolean): void => {
      blocked.current = false;
      setConflict(false);
      if (!keep) {
        take(next);
        return;
      }
      accept(draftOf(next), next.version);
      flush();
    },
    [accept, flush, take],
  );

  const adopt = useCallback(
    (next: MarkdownDocument): boolean => {
      if (next.version <= versionRef.current) return true;
      if (inFlight.current || blocked.current || !same(latest.current, server.current)) return false;
      take(next);
      return true;
    },
    [take],
  );

  // A failure stays on screen until the next attempt; otherwise unsaved edits are on their way.
  const saveState: DocumentSaveState = conflict
    ? 'error'
    : outcome === 'saving' || outcome === 'offline' || outcome === 'error'
      ? outcome
      : dirty
        ? 'saving'
        : outcome;

  return {
    draft,
    setTitle: useCallback((title: string) => {
      setDraft((current) => ({ ...current, title }));
    }, []),
    setBody: useCallback((body: string) => {
      setDraft((current) => ({ ...current, body }));
    }, []),
    saveState,
    conflict,
    version,
    saveNow: flush,
    adopt,
    reload: useCallback(
      (next: MarkdownDocument) => {
        resolve(next, false);
      },
      [resolve],
    ),
    overwrite: useCallback(
      (next: MarkdownDocument) => {
        resolve(next, true);
      },
      [resolve],
    ),
  };
}
