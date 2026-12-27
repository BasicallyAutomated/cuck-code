/**
 * The workspace backend for desktop local mode (`CAPABILITIES.code.localMode`, a granted folder): every operation
 * of the Code tab is a tool call (protocol v1) on the desktop app's Rust tool host, through `Platform.localTools`.
 * Two host sessions on the folder:
 *  - `ui`: the user's own actions (open, save, search, commit, a terminal, a test run). The user pressed for exactly
 *    that call, so a prompt the host raises for it is answered "allow once" here: the host still confines paths,
 *    refuses denied commands, scrubs the environment and writes its audit log;
 *  - `agent` (opened with the first turn): the agent's tool calls (`runLocalTurn`), whose prompts go to the user as
 *    `permission_request` parts (`hostPermissions`).
 * Commits run git hooks only when the folder's settings say so (`runGitHooks`, applied by the host). There is no
 * language server on this side (`language: null`): diagnostics come from the server's proxy only.
 */
import type { ApiClient } from '../../../api/index.ts';
import { ApiRequestError } from '../../../api/index.ts';
import { CODE_FILE_BYTES_MAX } from '../../../api/contract/index.ts';
import type {
  ApiErrorCode,
  CodeTestRun,
  CodeTreeListing,
  PermissionMode,
  PermissionRequestPart,
  TestCase,
} from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import { uuidv7 } from '../../../lib/uuid.ts';
import type { LocalSessionEvent, LocalToolSession, PlatformLocalTools } from '../../../platform/index.ts';
import type {
  CallEvent,
  ToolErrorCode,
  ToolInput,
  ToolName,
  ToolOutput,
  ToolResult,
} from '../../../../packages/tool-host/src/protocol/index.ts';
import {
  appendCapped,
  outputChannel,
  type CodeWorkspaceBackend,
  type WorkspaceTerminal,
  type WorkspaceTestRun,
} from '@cuckcode/ui/code';
import { runLocalTurn } from './local-turn.ts';
import { toPermissionPart } from './permissions.ts';

/** Tool errors in the API's vocabulary, so the tab's states and toasts read them like the server's. */
const TO_API: Partial<Record<ToolErrorCode, ApiErrorCode>> = {
  not_found: 'not_found',
  already_exists: 'conflict',
  conflict: 'conflict',
  outside_root: 'forbidden',
  protected_path: 'forbidden',
  permission_denied: 'forbidden',
  command_denied: 'forbidden',
  timeout: 'timeout',
  cancelled: 'cancelled',
  io_error: 'server',
  internal: 'server',
};

/** One `fs.read` part: under the tool host's 1 MiB `maxReadBytes`. */
const READ_CHUNK_BYTES = 768 * 1024;

function toApiError(code: string, message: string): ApiRequestError {
  const mapped = TO_API[code as ToolErrorCode] ?? 'validation';
  return new ApiRequestError({ code: mapped, message, retryable: mapped === 'server', requestId: '' });
}

export interface LocalWorkspaceOptions {
  readonly api: Pick<ApiClient, 'sendCodeMessage' | 'submitCodeToolResult'>;
  readonly tools: PlatformLocalTools;
  readonly projectId: string;
}

/** Opens the folder's `ui` host session; the `agent` one opens with the first turn. */
export async function openLocalWorkspace(options: LocalWorkspaceOptions): Promise<CodeWorkspaceBackend> {
  const terminals = new Map<string, ReturnType<typeof terminalState>>();
  const changed = new Set<(paths: readonly string[]) => void>();
  const prompts = new Set<(part: PermissionRequestPart) => void>();
  const runs = new Set<AbortController>();
  let disposed = false;

  const onUiEvent = (event: LocalSessionEvent): void => {
    if (event.kind === 'permission') {
      // The user's own action (see above): allowed once, for this call only.
      void ui.answer(event.request.requestId, 'allow_once').catch(() => undefined);
      return;
    }
    const terminal = terminals.get(event.ptyId);
    if (!terminal) return;
    if (event.kind === 'pty.output') terminal.write(event.data);
    else terminal.exit(event.exitCode);
  };
  const ui: LocalToolSession = await options.tools.open(options.projectId, onUiEvent);
  let agent: Promise<LocalToolSession> | null = null;
  const agentSession = (): Promise<LocalToolSession> => {
    agent ??= options.tools.open(options.projectId, (event) => {
      if (event.kind !== 'permission') return;
      const part = toPermissionPart(event.request);
      for (const listener of prompts) listener(part);
    });
    return agent;
  };

  async function call<T extends ToolName>(
    tool: T,
    input: ToolInput<T>,
    extra: { readonly signal?: AbortSignal; readonly onEvent?: (event: CallEvent) => void } = {},
  ): Promise<ToolOutput<T>> {
    const result = (await ui.call(
      { id: uuidv7(), tool, input },
      {
        ...(extra.signal === undefined ? {} : { signal: extra.signal }),
        ...(extra.onEvent === undefined ? {} : { onEvent: extra.onEvent }),
      },
    )) as ToolResult<T>;
    if (!result.ok) throw toApiError(result.error.code, result.error.message);
    return result.output;
  }

  const notifyChanged = (paths: readonly string[]): void => {
    for (const listener of changed) listener(paths);
  };

  async function gitStates(): Promise<Map<string, CodeTreeListing['entries'][number]['git']>> {
    const states = new Map<string, CodeTreeListing['entries'][number]['git']>();
    const status = await call('git.status', {}).catch(() => null);
    for (const file of status?.files ?? []) {
      states.set(file.path, file.worktree === 'unmodified' ? file.index : file.worktree);
      for (let slash = file.path.indexOf('/'); slash > 0; slash = file.path.indexOf('/', slash + 1)) {
        states.set(file.path.slice(0, slash), 'modified');
      }
    }
    return states;
  }

  const backend: CodeWorkspaceBackend = {
    kind: 'local',
    projectId: options.projectId,
    toolHost: 'client',
    language: null,

    async listDir(path, signal) {
      const [listing, states] = await Promise.all([
        call('fs.list', path === undefined ? {} : { path }, signal === undefined ? {} : { signal }),
        gitStates(),
      ]);
      return {
        path: listing.path,
        entries: listing.entries.flatMap((entry) =>
          entry.kind === 'other'
            ? []
            : [
                {
                  name: entry.name,
                  path: entry.path,
                  kind: entry.kind,
                  size: entry.size,
                  git: states.get(entry.path) ?? null,
                  outsideRoot: entry.outsideRoot ?? false,
                },
              ],
        ),
        truncated: listing.truncated,
      };
    },

    async listFiles(q, signal) {
      const found = await call('fs.glob', { pattern: '**/*' }, signal === undefined ? {} : { signal });
      const wanted = q.toLowerCase();
      const paths = found.paths.filter((path) => {
        let at = 0;
        for (const char of path.toLowerCase()) if (char === wanted[at]) at += 1;
        return at === wanted.length;
      });
      return { paths: paths.slice(0, 200), truncated: found.truncated || paths.length > 200 };
    },

    async readFile(path, signal) {
      const read = await call('fs.read', { path }, signal === undefined ? {} : { signal });
      return {
        path: read.path,
        content: read.content,
        etag: read.etag,
        size: read.size,
        binary: read.binary,
        encoding: read.encoding,
        lineEnding: read.lineEnding,
        totalLines: read.totalLines,
        startLine: read.startLine,
        endLine: read.endLine,
        truncated: read.truncated,
        language: null,
      };
    },

    // The tool host's base64 read answers at most `maxReadBytes` (1 MiB once encoded) per call, so a file is read in
    // parts (`byteOffset`/`byteLength`) and assembled; the same size limit as the server's `file-bytes` applies.
    async readBytes(path, signal) {
      const parts: Uint8Array[] = [];
      let at = 0;
      for (;;) {
        const read = await call(
          'fs.read',
          { path, encoding: 'base64', byteOffset: at, byteLength: READ_CHUNK_BYTES },
          signal === undefined ? {} : { signal },
        );
        if (read.size > CODE_FILE_BYTES_MAX) {
          throw new ApiRequestError({
            code: 'validation',
            message: t('ui.fileViewer.tooLarge.title'),
            retryable: false,
            requestId: '',
          });
        }
        const raw = atob(read.content);
        const bytes = new Uint8Array(raw.length);
        for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
        parts.push(bytes);
        at += bytes.length;
        if (bytes.length === 0 || at >= read.size) break;
      }
      return new Blob(parts as BlobPart[]);
    },

    async writeFile(body) {
      const written = await call('fs.write', { path: body.path, content: body.content, baseEtag: body.baseEtag });
      notifyChanged([written.path]);
      return written;
    },

    async search(query, signal) {
      const found = await call(
        'fs.grep',
        {
          pattern: query.q,
          literal: query.regex !== true,
          ignoreCase: query.caseSensitive !== true,
          ...(query.include === undefined || query.include === '' ? {} : { glob: query.include }),
          ...(query.limit === undefined ? {} : { limit: query.limit }),
        },
        signal === undefined ? {} : { signal },
      );
      return {
        matches: found.matches.map(({ path, line, column, text }) => ({ path, line, column, text })),
        filesSearched: found.filesSearched,
        truncated: found.truncated,
      };
    },

    gitStatus: (signal) => call('git.status', {}, signal === undefined ? {} : { signal }),
    gitDiff: (query, signal) =>
      call(
        'git.diff',
        {
          ...(query.path === undefined ? {} : { path: query.path }),
          ...(query.staged === undefined ? {} : { staged: query.staged }),
        },
        signal === undefined ? {} : { signal },
      ),
    async commit(body) {
      const done = await call('git.commit', {
        message: body.message,
        ...(body.paths === undefined ? {} : { paths: body.paths }),
      });
      notifyChanged([]);
      return done;
    },
    branches: (signal) => call('git.branch.list', {}, signal === undefined ? {} : { signal }),
    async createBranch(body) {
      const branch = await call('git.branch.create', body);
      if (body.switch === true) notifyChanged([]);
      return branch;
    },
    async switchBranch(body) {
      const branch = await call('git.branch.switch', body);
      notifyChanged([]);
      return branch;
    },

    async openTerminal({ cols, rows }) {
      const opened = await call('pty.open', { cols, rows });
      const state = terminalState();
      terminals.set(opened.ptyId, state);
      const terminal: WorkspaceTerminal = {
        id: opened.ptyId,
        shell: opened.shell,
        output: state.channel,
        scrollback: () => state.scrollback,
        input: (data) => {
          void call('pty.input', { ptyId: opened.ptyId, data }).catch(() => undefined);
        },
        resize: (nextCols, nextRows) => {
          void call('pty.resize', { ptyId: opened.ptyId, cols: nextCols, rows: nextRows }).catch(() => undefined);
        },
        onExit: (listener) => {
          state.exits.add(listener);
          return () => {
            state.exits.delete(listener);
          };
        },
        close: async () => {
          terminals.delete(opened.ptyId);
          state.channel.clear();
          await call('pty.close', { ptyId: opened.ptyId }).catch(() => undefined);
        },
      };
      return terminal;
    },

    runTests(filter) {
      const controller = new AbortController();
      runs.add(controller);
      const channel = outputChannel();
      const listeners = new Set<(run: CodeTestRun) => void>();
      const cases: TestCase[] = [];
      let log = '';
      let run: CodeTestRun = {
        id: uuidv7(),
        projectId: options.projectId,
        command: '',
        status: 'running',
        summary: { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 },
        suites: [],
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      const set = (next: CodeTestRun): void => {
        run = next;
        for (const listener of listeners) listener(run);
      };
      void call('test.run', filter === undefined ? {} : { filter }, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.kind === 'output') {
            log = appendCapped(log, event.data);
            channel.write(event.data);
            return;
          }
          cases.push(event.case);
          set({
            ...run,
            summary: {
              ...run.summary,
              total: cases.length,
              passed: cases.filter((testCase) => testCase.status === 'passed').length,
              failed: cases.filter((testCase) => testCase.status === 'failed').length,
              skipped: cases.filter((testCase) => testCase.status === 'skipped').length,
            },
          });
        },
      })
        .then(
          (result) => {
            set({
              ...run,
              status: result.status,
              summary: result.summary,
              suites: result.suites,
              finishedAt: new Date().toISOString(),
            });
          },
          () => {
            set({
              ...run,
              status: controller.signal.aborted ? 'cancelled' : 'error',
              finishedAt: new Date().toISOString(),
            });
          },
        )
        .finally(() => {
          runs.delete(controller);
        });
      const handle: WorkspaceTestRun = {
        id: run.id,
        current: () => run,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        output: channel,
        log: () => log,
        cancel: async () => {
          controller.abort();
          await Promise.resolve();
        },
      };
      return Promise.resolve(handle);
    },

    onFilesChanged(listener) {
      changed.add(listener);
      return () => {
        changed.delete(listener);
      };
    },

    commandOutput: () => null,

    startTurn(sessionId, request, onEvent) {
      const controller = new AbortController();
      // This page's host runs the turn's tools, so the turn goes with the workspace (`dispose`), never with a view:
      // a view that goes away only stops listening (`detach`), and one that comes back re-attaches.
      runs.add(controller);
      let listening = true;
      const done = agentSession().then((tools) =>
        runLocalTurn({
          api: options.api,
          sessionId,
          content: request.content,
          clientMessageId: request.clientMessageId,
          assistantClientMessageId: request.assistantClientMessageId,
          ...(request.modelId === undefined ? {} : { modelId: request.modelId }),
          ...(request.effort === undefined ? {} : { effort: request.effort }),
          ...(request.liveActivity === undefined ? {} : { liveActivity: request.liveActivity }),
          ...(request.context === undefined ? {} : { context: request.context }),
          tools,
          signal: controller.signal,
          onEvent: (event) => {
            if (listening) onEvent(event);
            // The agent's writes land on disk here: the tree and open files refresh.
            if (event.type === 'message.part' && event.part.type === 'file_edit' && event.part.status === 'applied') {
              notifyChanged([event.part.path]);
            }
          },
        }),
      );
      void done.finally(() => runs.delete(controller)).catch(() => undefined);
      return {
        docId: request.assistantClientMessageId,
        done,
        cancel: () => {
          controller.abort();
        },
        detach: () => {
          listening = false;
        },
      };
    },

    hostPermissions: {
      subscribe(listener) {
        prompts.add(listener);
        return () => {
          prompts.delete(listener);
        };
      },
      async answer(requestId, decision) {
        await (await agentSession()).answer(requestId, decision);
      },
      async setMode(mode: PermissionMode) {
        // Local mode offers neither bypass nor auto (its reviewer is the agent runtime's, not run here yet).
        if (mode === 'bypass' || mode === 'auto') return;
        await (await agentSession()).setMode(mode);
      },
    },

    // On the agent's session: its host took the checkpoint.
    async restoreCheckpoint(checkpointId) {
      const tools = await agentSession();
      const result = (await tools.call({
        id: uuidv7(),
        tool: 'checkpoint.restore',
        input: { checkpointId },
      })) as ToolResult<'checkpoint.restore'>;
      if (!result.ok) throw toApiError(result.error.code, result.error.message);
      notifyChanged([...result.output.restored, ...result.output.deleted]);
      return result.output;
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      for (const controller of runs) controller.abort();
      runs.clear();
      const open = [...terminals.keys()];
      terminals.clear();
      await Promise.all(open.map((ptyId) => call('pty.close', { ptyId }).catch(() => undefined)));
      changed.clear();
      prompts.clear();
      const closing = agent;
      agent = null;
      await Promise.all([
        ui.close().catch(() => undefined),
        closing?.then((session) => session.close()).catch(() => undefined),
      ]);
    },
  };
  return backend;
}

/** One local terminal's output fan-out, scrollback and exit listeners. */
function terminalState() {
  const channel = outputChannel();
  const exits = new Set<(exitCode: number | null) => void>();
  const state = {
    channel,
    exits,
    scrollback: '',
    write(data: string) {
      state.scrollback = appendCapped(state.scrollback, data);
      channel.write(data);
    },
    exit(exitCode: number | null) {
      for (const listener of exits) listener(exitCode);
    },
  };
  return state;
}
