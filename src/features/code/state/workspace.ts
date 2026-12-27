/**
 * One open workspace, as the views see it: the project, its backend, the switches, the document model, the agent,
 * the bottom panel's state and the editor's open tabs — one context value, created by WorkspaceView. Views read
 * what they need with `useWorkspace()`; nothing here draws anything.
 */
import { useQueryClient } from '@tanstack/react-query';
import { createContext, use, useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import type { CodeProject, PermissionMode } from '../../../api/contract/index.ts';
import type { CodeWorkspaceSwitches } from '../../../app/code/switches.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { workspaceKeys } from '../queries.ts';
import type { AgentController, AgentState } from './agent.ts';
import type { CodeDocumentModel, CodeDocumentState } from './documents.ts';
import type { ProblemsState, TerminalsState, TestRunState } from './panels.ts';

/** What an editor tab shows: a file, an agent edit to review, a working-tree change, or the project's live preview. */
export type EditorEntry =
  | { readonly id: string; readonly kind: 'file'; readonly path: string }
  | { readonly id: string; readonly kind: 'edit'; readonly path: string; readonly partId: string }
  | { readonly id: string; readonly kind: 'change'; readonly path: string }
  | { readonly id: string; readonly kind: 'preview'; readonly path: string };

export const fileEntry = (path: string): EditorEntry => ({ id: `file:${path}`, kind: 'file', path });
export const editEntry = (path: string, partId: string): EditorEntry => ({
  id: `edit:${partId}`,
  kind: 'edit',
  path,
  partId,
});
export const changeEntry = (path: string): EditorEntry => ({ id: `change:${path}`, kind: 'change', path });
/** The live preview: ONE tab, opened on a page (a later page opens in the same tab). */
export const previewEntry = (path: string): EditorEntry => ({ id: 'preview', kind: 'preview', path });

/** A line to reveal once a file's editor is ready (1-based). */
export interface RevealRequest {
  readonly path: string;
  readonly line: number;
  readonly column?: number;
  /** Increments per request, so revealing the same line twice works. */
  readonly serial: number;
}

export interface EditorTabsState {
  readonly entries: readonly EditorEntry[];
  readonly activeId: string | null;
  readonly reveal: RevealRequest | null;
  readonly open: (entry: EditorEntry, at?: { readonly line: number; readonly column?: number }) => void;
  readonly select: (id: string) => void;
  readonly close: (id: string) => void;
}

export function useEditorTabs(documents: CodeDocumentModel): EditorTabsState {
  const [entries, setEntries] = useState<readonly EditorEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [reveal, setReveal] = useState<RevealRequest | null>(null);

  const open = useCallback(
    (entry: EditorEntry, at?: { readonly line: number; readonly column?: number }) => {
      if (entry.kind === 'file') documents.open(entry.path);
      setEntries((current) =>
        current.some((candidate) => candidate.id === entry.id)
          ? // The one preview tab moves to the page asked for; every other tab is kept as it is.
            entry.kind === 'preview'
            ? current.map((candidate) => (candidate.id === entry.id ? entry : candidate))
            : current
          : [...current, entry],
      );
      setActiveId(entry.id);
      if (at !== undefined) {
        setReveal((current) => ({
          path: entry.path,
          line: at.line,
          ...(at.column === undefined ? {} : { column: at.column }),
          serial: (current?.serial ?? 0) + 1,
        }));
      }
    },
    [documents],
  );

  const close = useCallback(
    (id: string) => {
      const index = entries.findIndex((entry) => entry.id === id);
      const closing = entries[index];
      if (closing === undefined) return;
      const rest = entries.filter((entry) => entry.id !== id);
      if (closing.kind === 'file') documents.close(closing.path);
      setEntries(rest);
      if (activeId === id) setActiveId((rest[index] ?? rest[index - 1])?.id ?? null);
    },
    [documents, entries, activeId],
  );

  // One object while nothing in it changes: it is part of the workspace's context value (../views/WorkspaceView.tsx).
  return useMemo(
    () => ({ entries, activeId, reveal, open, select: setActiveId, close }),
    [entries, activeId, reveal, open, close],
  );
}

/** One document's state (re-renders on its changes only): the hook the editor reads — the 5G seam's other half. */
export function useCodeDocument(documents: CodeDocumentModel, path: string): CodeDocumentState | undefined {
  const subscribe = useCallback((listener: () => void) => documents.subscribe(path, listener), [documents, path]);
  return useSyncExternalStore(subscribe, () => documents.get(path));
}

/**
 * The whole agent state: re-renders on EVERY change (a part, a busy mark, a line of command output). A view that
 * reads one field takes `useAgentSelector` instead, so the workspace does not re-render while a turn streams.
 */
export function useAgentState(agent: AgentController): AgentState {
  const subscribe = useCallback((listener: () => void) => agent.subscribe(listener), [agent]);
  return useSyncExternalStore(subscribe, () => agent.state());
}

/** A getSnapshot for one slice: the same value object while the slice is equal (useSyncExternalStore needs that). */
function sliceSnapshot<T>(
  agent: AgentController,
  selector: (state: AgentState) => T,
  isEqual: (a: T, b: T) => boolean,
): () => T {
  let last: { readonly state: AgentState; readonly value: T } | null = null;
  return () => {
    const state = agent.state();
    if (last !== null && last.state === state) return last.value;
    const value = selector(state);
    const kept = last !== null && isEqual(last.value, value) ? last.value : value;
    last = { state, value: kept };
    return kept;
  };
}

/**
 * One slice of the agent state: the view re-renders only when the slice changes (`isEqual`, `Object.is` by default).
 * Pass a stable selector (a module-level function, or one from useCallback): a new one re-selects.
 */
export function useAgentSelector<T>(
  agent: AgentController,
  selector: (state: AgentState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const subscribe = useCallback((listener: () => void) => agent.subscribe(listener), [agent]);
  const getSnapshot = useMemo(() => sliceSnapshot(agent, selector, isEqual), [agent, selector, isEqual]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

/** The session (re-renders when it changes, not on every part). */
export const selectSession = (state: AgentState): AgentState['session'] => state.session;
export const selectSessionId = (state: AgentState): string | null => state.session?.id ?? null;
export const selectMode = (state: AgentState): PermissionMode | null => state.session?.permissionMode ?? null;
export const selectMessages = (state: AgentState): AgentState['messages'] => state.messages;
export const selectMessageCount = (state: AgentState): number => state.messages.length;
export const selectRunning = (state: AgentState): boolean => state.running;
export const selectBusyIds = (state: AgentState): AgentState['busyIds'] => state.busyIds;
export const selectOutputs = (state: AgentState): AgentState['outputs'] => state.outputs;

export interface WorkspaceValue {
  readonly project: CodeProject;
  readonly backend: CodeWorkspaceBackend;
  readonly switches: CodeWorkspaceSwitches;
  readonly keys: ReturnType<typeof workspaceKeys>;
  readonly documents: CodeDocumentModel;
  readonly agent: AgentController;
  readonly editor: EditorTabsState;
  readonly terminals: TerminalsState;
  readonly tests: TestRunState;
  readonly problems: ProblemsState;
  /** Opens a file in the editor (at a line). */
  readonly openFile: (path: string, at?: { readonly line: number; readonly column?: number }) => void;
  /** Files changed (the agent, a restore, a commit, a checkout): refetch the tree, git and the open files. */
  readonly refresh: (paths: readonly string[]) => void;
}

export const WorkspaceContext = createContext<WorkspaceValue | null>(null);

export function useWorkspace(): WorkspaceValue {
  const value = use(WorkspaceContext);
  if (!value) throw new Error('useWorkspace() outside a Code workspace');
  return value;
}

/** The refresh a workspace runs when files change: its cached tree, git and file lists, and its open documents. */
export function useWorkspaceRefresh(
  backend: CodeWorkspaceBackend,
  documents: CodeDocumentModel,
): (paths: readonly string[]) => void {
  const client = useQueryClient();
  const keys = useMemo(() => workspaceKeys(backend.projectId, backend.kind), [backend]);
  return useCallback(
    (paths: readonly string[]) => {
      void client.invalidateQueries({ queryKey: keys.root });
      documents.externalChange(paths);
    },
    [client, keys, documents],
  );
}
