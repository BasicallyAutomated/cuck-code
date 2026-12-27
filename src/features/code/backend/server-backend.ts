/**
 * The workspace backend on the server's sandbox: the Code API (src/api/contract/code.ts) for requests, and ONE
 * realtime subscription for the live data — terminal and command output (`code.output` / `code.exit`), test cases
 * (`code.test`), diagnostics (`code.diagnostics`), language-server answers (`code.lsp.response`) and file changes
 * (`code.files.changed`). Output that arrives for a stream before the tab registered it (a fast command) is kept, so
 * a terminal, a run or a command card starts with everything its stream wrote. `dispose()` closes the terminals,
 * cancels running test runs and drops the subscription.
 *
 * Terminals stream with offsets instead (`code.terminal.*`, A1.12) through the kit's realtime transport over the same
 * connection (./terminal-link.ts): a dropped connection resumes where the terminal's output left off, and what is
 * typed while it is down is sent when it is back.
 */
import type { ApiClient } from '../../../api/index.ts';
import type { CodeDiagnostic, CodeLspResult, CodeTestRun, TestCase } from '../../../api/contract/index.ts';
import {
  appendCapped,
  createRealtimeTransport,
  outputChannel,
  type CodeWorkspaceBackend,
  type OutputSource,
  type WorkspaceLanguage,
  type WorkspaceTestRun,
  type WorkspaceUploadOutcome,
} from '@cuckcode/ui/code';
import { uuidv7 } from '../../../lib/uuid.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { followTerminal } from '../../../app/code/terminal/follow-terminal.ts';
import { createTerminalLink } from '../../../app/code/terminal/terminal-link.ts';

/** How long a language-server request waits for its answer before it counts as "nothing there". */
export const LSP_TIMEOUT_MS = 5_000;

export interface ServerWorkspaceOptions {
  readonly api: ApiClient;
  readonly projectId: string;
  /** `CAPABILITIES.code.languageServer` (via codeWorkspaceSwitches): off means no diagnostics, no `code.lsp.*`. */
  readonly languageServer: boolean;
}

interface Stream {
  text: string;
  readonly channel: ReturnType<typeof outputChannel>;
  readonly exits: Set<(exitCode: number | null) => void>;
}

export function createServerWorkspace({
  api,
  projectId,
  languageServer,
}: ServerWorkspaceOptions): CodeWorkspaceBackend {
  const streams = new Map<string, Stream>();
  const runs = new Map<string, { set: (run: CodeTestRun) => void; cases: TestCase[]; current: () => CodeTestRun }>();
  const terminals = new Map<string, () => void>();
  const link = createTerminalLink(api);
  const transport = createRealtimeTransport(link);
  const changed = new Set<(paths: readonly string[]) => void>();
  const diagnostics = new Set<(path: string, list: readonly CodeDiagnostic[]) => void>();
  const answers = new Map<string, (result: CodeLspResult | null) => void>();
  let disposed = false;

  const stream = (id: string): Stream => {
    let entry = streams.get(id);
    if (!entry) {
      entry = { text: '', channel: outputChannel(), exits: new Set() };
      streams.set(id, entry);
    }
    return entry;
  };

  // The documents the editor has open, so a (re)opened connection can tell the server again: it drops actions while
  // the connection is not open, and a new connection knows no document.
  const documents = new Map<string, { readonly text: string; readonly version: number }>();

  const unsubscribe = api.subscribe((event) => {
    switch (event.type) {
      case 'realtime.status':
        if (event.status !== 'open' || !languageServer) return;
        for (const [path, document] of documents) {
          api.sendRealtime({ type: 'code.lsp.open', projectId, path, ...document });
        }
        return;
      case 'code.output': {
        const entry = stream(event.streamId);
        entry.text = appendCapped(entry.text, event.data);
        entry.channel.write(event.data);
        return;
      }
      case 'code.exit': {
        for (const listener of streams.get(event.streamId)?.exits ?? []) listener(event.exitCode);
        const run = runs.get(event.streamId);
        if (run) {
          void api.getCodeTestRun(projectId, event.streamId).then(run.set, () => undefined);
        }
        return;
      }
      case 'code.test': {
        const run = runs.get(event.runId);
        if (!run) return;
        run.cases.push(event.testCase);
        const current = run.current();
        if (current.status !== 'running') return;
        run.set({ ...current, summary: summarize(run.cases, current.summary.durationMs) });
        return;
      }
      case 'code.files.changed':
        if (event.projectId !== projectId) return;
        for (const listener of changed) listener(event.paths);
        return;
      case 'code.diagnostics':
        if (event.projectId !== projectId) return;
        for (const listener of diagnostics) listener(event.path, event.diagnostics);
        return;
      case 'code.lsp.response':
        answers.get(event.requestId)?.(event.result);
        return;
      default:
        return;
    }
  });

  const language: WorkspaceLanguage | null = languageServer
    ? {
        diagnostics: async (signal) =>
          (await api.getCodeDiagnostics(projectId, {}, signal === undefined ? {} : { signal })).diagnostics,
        onDiagnostics(listener) {
          diagnostics.add(listener);
          return () => {
            diagnostics.delete(listener);
          };
        },
        open: (path, text, version) => {
          documents.set(path, { text, version });
          api.sendRealtime({ type: 'code.lsp.open', projectId, path, text, version });
        },
        change: (path, text, version) => {
          documents.set(path, { text, version });
          api.sendRealtime({ type: 'code.lsp.change', projectId, path, text, version });
        },
        close: (path) => {
          documents.delete(path);
          api.sendRealtime({ type: 'code.lsp.close', projectId, path });
        },
        request: (method, path, position, signal) =>
          new Promise<CodeLspResult | null>((resolve) => {
            const requestId = uuidv7();
            const finish = (result: CodeLspResult | null): void => {
              answers.delete(requestId);
              clearTimeout(timer);
              signal?.removeEventListener('abort', aborted);
              resolve(result);
            };
            const aborted = (): void => {
              finish(null);
            };
            const timer = setTimeout(aborted, LSP_TIMEOUT_MS);
            if (signal?.aborted === true) {
              finish(null);
              return;
            }
            signal?.addEventListener('abort', aborted, { once: true });
            answers.set(requestId, finish);
            api.sendRealtime({ type: 'code.lsp.request', requestId, projectId, method, path, position });
          }),
      }
    : null;

  return {
    kind: 'server',
    projectId,
    toolHost: 'server',
    language,
    listDir: (path, signal) =>
      api.listCodeTree(projectId, path === undefined ? {} : { path }, signal === undefined ? {} : { signal }),
    listFiles: (q, signal) =>
      api.listCodeFiles(projectId, q === '' ? {} : { q }, signal === undefined ? {} : { signal }),
    readFile: (path, signal) => api.readCodeFile(projectId, { path }, signal === undefined ? {} : { signal }),
    readBytes: (path, signal) => api.readCodeFileBytes(projectId, { path }, signal === undefined ? {} : { signal }),
    writeFile: (body) => api.writeCodeFile(projectId, body),
    createFolder: (body) => api.createCodeFolder(projectId, body),
    uploadFile(file, target, onProgress) {
      // The bytes go through the chunked uploads (api.worker), then the server puts them into the project.
      const handle = api.upload(file, {
        name: target.path.slice(target.path.lastIndexOf('/') + 1),
        ...(file.type === '' ? {} : { mimeType: file.type }),
        onProgress: ({ loadedBytes, totalBytes }) => {
          onProgress(totalBytes === 0 ? 1 : Math.min(1, loadedBytes / totalBytes));
        },
      });
      let cancelled = false;
      const done = handle.done.then(async (outcome): Promise<WorkspaceUploadOutcome> => {
        if (outcome.kind !== 'completed') return outcome;
        if (cancelled) return { kind: 'cancelled' };
        try {
          const placed = await api.placeCodeUpload(projectId, {
            uploadId: outcome.attachment.id,
            path: target.path,
            onConflict: target.onConflict,
          });
          return { kind: 'placed', placed };
        } catch (error) {
          return { kind: 'error', error: toApiErrorBody(error) };
        }
      });
      return {
        done,
        cancel: () => {
          cancelled = true;
          handle.cancel();
        },
      };
    },
    search: (query, signal) => api.searchCode(projectId, query, signal === undefined ? {} : { signal }),
    gitStatus: (signal) => api.getCodeGitStatus(projectId, signal === undefined ? {} : { signal }),
    gitDiff: (query, signal) => api.getCodeGitDiff(projectId, query, signal === undefined ? {} : { signal }),
    commit: (body) => api.commitCode(projectId, body),
    branches: (signal) => api.listCodeBranches(projectId, signal === undefined ? {} : { signal }),
    createBranch: (body) => api.createCodeBranch(projectId, body),
    switchBranch: (body) => api.switchCodeBranch(projectId, body),

    async openTerminal({ cols, rows }) {
      const opened = await api.openCodeTerminal(projectId, { cols, rows });
      const { terminal, unfollow } = followTerminal(transport, opened, async () => {
        if (!terminals.delete(opened.id)) return;
        await api.closeCodeTerminal(projectId, opened.id).catch(() => undefined);
      });
      terminals.set(opened.id, unfollow);
      return terminal;
    },

    async runTests(filter) {
      let run = await api.startCodeTestRun(projectId, filter === undefined ? {} : { filter });
      const listeners = new Set<(next: CodeTestRun) => void>();
      const entry = stream(run.id);
      runs.set(run.id, {
        cases: [],
        current: () => run,
        set: (next) => {
          run = next;
          if (next.status !== 'running') runs.delete(next.id);
          for (const listener of listeners) listener(run);
        },
      });
      const handle: WorkspaceTestRun = {
        id: run.id,
        current: () => run,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        output: entry.channel,
        log: () => entry.text,
        async cancel() {
          const cancelled = await api.cancelCodeTestRun(projectId, run.id).catch(() => null);
          if (cancelled) runs.get(run.id)?.set(cancelled);
        },
      };
      return handle;
    },

    onFilesChanged(listener) {
      changed.add(listener);
      return () => {
        changed.delete(listener);
      };
    },

    commandOutput(streamId): OutputSource {
      return {
        subscribe(listener) {
          const entry = stream(streamId);
          if (entry.text !== '') listener(entry.text);
          return entry.channel.subscribe(listener);
        },
      };
    },

    startTurn(sessionId, request, onEvent) {
      const handle = api.sendCodeMessage(sessionId, request, { onEvent });
      return {
        docId: handle.docId,
        done: handle.done,
        cancel: () => {
          handle.cancel();
        },
        detach: () => {
          handle.detach();
        },
      };
    },

    hostPermissions: null,
    restoreCheckpoint: null,

    async dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      for (const finish of [...answers.values()]) finish(null);
      const open = [...terminals.keys()];
      for (const unfollow of terminals.values()) unfollow();
      terminals.clear();
      transport.dispose();
      link.dispose();
      const running = [...runs.keys()];
      runs.clear();
      streams.clear();
      changed.clear();
      diagnostics.clear();
      await Promise.all([
        ...open.map((id) => api.closeCodeTerminal(projectId, id).catch(() => undefined)),
        ...running.map((id) => api.cancelCodeTestRun(projectId, id).catch(() => undefined)),
      ]);
    },
  };
}

/** A running run's counts from the cases finished so far. */
function summarize(cases: readonly TestCase[], durationMs: number): CodeTestRun['summary'] {
  const count = (status: TestCase['status']): number => cases.filter((testCase) => testCase.status === status).length;
  return {
    total: cases.length,
    passed: count('passed'),
    failed: count('failed'),
    skipped: count('skipped'),
    durationMs,
  };
}
