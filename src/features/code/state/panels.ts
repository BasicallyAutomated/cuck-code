/**
 * The bottom panel's live state, per workspace backend: the open terminals (PTYs on the project's tool host), the
 * latest test run with its log, and the problems (the language server's diagnostics, live). Each hook ends what it
 * opened when the workspace goes (the backend's `dispose()` is the backstop: it closes every terminal and run).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ApiErrorBody, CodeDiagnostic, CodeTestRun } from '../../../api/contract/index.ts';
import type { CodeWorkspaceBackend, WorkspaceTerminal, WorkspaceTestRun } from '@cuckcode/ui/code';
import { toApiErrorBody } from '../../../app/shell/index.ts';

/** A new terminal's size before its first fit (the Terminal reports its real size right after). */
export const TERMINAL_START_SIZE = { cols: 80, rows: 24 } as const;

export interface TerminalsState {
  readonly terminals: readonly WorkspaceTerminal[];
  readonly activeId: string | null;
  readonly opening: boolean;
  readonly error: ApiErrorBody | null;
  readonly open: () => Promise<void>;
  readonly close: (id: string) => Promise<void>;
  readonly select: (id: string) => void;
}

export function useTerminals(backend: CodeWorkspaceBackend, enabled: boolean): TerminalsState {
  const [terminals, setTerminals] = useState<readonly WorkspaceTerminal[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const live = useRef<WorkspaceTerminal[]>([]);

  useEffect(
    () => () => {
      // Leaving the project (or the tab): every terminal it opened ends.
      for (const terminal of live.current) void terminal.close();
      live.current = [];
    },
    [backend],
  );

  const open = useCallback(async () => {
    if (!enabled) return;
    setOpening(true);
    setError(null);
    try {
      const terminal = await backend.openTerminal(TERMINAL_START_SIZE);
      live.current = [...live.current, terminal];
      setTerminals(live.current);
      setActiveId(terminal.id);
    } catch (failure) {
      setError(toApiErrorBody(failure));
    } finally {
      setOpening(false);
    }
  }, [backend, enabled]);

  const close = useCallback(async (id: string) => {
    const terminal = live.current.find((candidate) => candidate.id === id);
    live.current = live.current.filter((candidate) => candidate.id !== id);
    setTerminals(live.current);
    setActiveId((current) => (current === id ? (live.current.at(-1)?.id ?? null) : current));
    await terminal?.close();
  }, []);

  // One object while nothing in it changes: it is part of the workspace's context value (../views/WorkspaceView.tsx).
  return useMemo(
    () => ({ terminals, activeId, opening, error, open, close, select: setActiveId }),
    [terminals, activeId, opening, error, open, close],
  );
}

export interface TestRunState {
  readonly run: CodeTestRun | null;
  /** The runner's output so far. */
  readonly log: string;
  readonly starting: boolean;
  readonly error: ApiErrorBody | null;
  readonly start: (filter?: string) => Promise<void>;
  readonly cancel: () => Promise<void>;
}

export function useTestRun(backend: CodeWorkspaceBackend, enabled: boolean): TestRunState {
  const [handle, setHandle] = useState<WorkspaceTestRun | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [, setOutputTick] = useState(0);

  const subscribe = useCallback((listener: () => void) => handle?.subscribe(listener) ?? (() => undefined), [handle]);
  const run = useSyncExternalStore(subscribe, () => handle?.current() ?? null);

  // The log is the handle's own (capped) text; each chunk re-renders to show it.
  useEffect(() => {
    if (!handle) return undefined;
    return handle.output.subscribe(() => {
      setOutputTick((tick) => tick + 1);
    });
  }, [handle]);
  const log = handle?.log() ?? '';

  useEffect(
    () => () => {
      if (handle?.current().status === 'running') void handle.cancel();
    },
    [handle],
  );

  const start = useCallback(
    async (filter?: string) => {
      if (!enabled) return;
      setStarting(true);
      setError(null);
      try {
        setHandle(await backend.runTests(filter));
      } catch (failure) {
        setError(toApiErrorBody(failure));
      } finally {
        setStarting(false);
      }
    },
    [backend, enabled],
  );

  const cancel = useCallback(async () => {
    await handle?.cancel();
  }, [handle]);

  return useMemo(() => ({ run, log, starting, error, start, cancel }), [run, log, starting, error, start, cancel]);
}

export interface ProblemsState {
  readonly status: 'off' | 'loading' | 'ready' | 'error';
  readonly diagnostics: readonly CodeDiagnostic[];
  readonly error: ApiErrorBody | null;
  readonly retry: () => void;
  /** Counts for the status bar. */
  readonly errors: number;
  readonly warnings: number;
}

/** The project's diagnostics: one fetch, then each file's list replaced as the language server pushes it. */
export function useProblems(backend: CodeWorkspaceBackend): ProblemsState {
  const language = backend.language;
  const [byPath, setByPath] = useState<ReadonlyMap<string, readonly CodeDiagnostic[]>>(new Map());
  const [status, setStatus] = useState<ProblemsState['status']>(language ? 'loading' : 'off');
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!language) return undefined;
    const controller = new AbortController();
    const off = language.onDiagnostics((path, list) => {
      setByPath((current) => new Map(current).set(path, list));
    });
    language.diagnostics(controller.signal).then(
      (list) => {
        const grouped = new Map<string, CodeDiagnostic[]>();
        for (const diagnostic of list)
          grouped.set(diagnostic.path, [...(grouped.get(diagnostic.path) ?? []), diagnostic]);
        setByPath((current) => new Map([...grouped, ...current]));
        setStatus('ready');
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        setError(toApiErrorBody(failure));
        setStatus('error');
      },
    );
    return () => {
      controller.abort();
      off();
    };
  }, [language, attempt]);

  const diagnostics = useMemo(() => [...byPath.values()].flat(), [byPath]);
  const retry = useCallback(() => {
    setStatus('loading');
    setError(null);
    setAttempt((count) => count + 1);
  }, []);
  const shown = language ? status : 'off';
  return useMemo(
    () => ({
      status: shown,
      diagnostics,
      error,
      retry,
      errors: diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length,
      warnings: diagnostics.filter((diagnostic) => diagnostic.severity === 'warning').length,
    }),
    [shown, diagnostics, error, retry],
  );
}
