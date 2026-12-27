/**
 * A small controller for one local agent conversation on a project's granted folder (framework-free; React reads it
 * through `useSyncExternalStore`): opens the local tool host and a client-hosted session on first use, runs each turn
 * with `runLocalTurn`, keeps the reply's parts as they stream, and holds the local permission requests (as
 * `permission_request` parts) until the user answers them. Settings › Local folders' test drive uses it; the Code
 * tab can drive its agent chat with the same calls.
 */
import type { ApiClient } from '../../../api/index.ts';
import type { MessagePart, PermissionRequestPart, StreamOutcome } from '../../../api/contract/index.ts';
import type {
  LocalPermissionMode,
  LocalSessionEvent,
  LocalToolSession,
  PlatformLocalTools,
} from '../../../platform/index.ts';
import type { PermissionDecision } from '../../../../packages/tool-host/src/protocol/index.ts';
import { startSessionRequest, type CodeWorkspaceSwitches } from '../switches.ts';
import { runLocalTurn } from './local-turn.ts';
import { answeredPart, toPermissionPart } from './permissions.ts';

export type LocalDriveStatus = 'idle' | 'running' | 'completed' | 'stopped' | 'failed';

export interface LocalDriveState {
  readonly status: LocalDriveStatus;
  /** The reply's parts so far (plan, file edits, commands, test runs, checkpoints, tool calls). */
  readonly parts: readonly MessagePart[];
  /** The local host's permission requests this turn, pending or answered, oldest first. */
  readonly permissions: readonly PermissionRequestPart[];
  /** The reply's text once it completed. */
  readonly reply: string | null;
}

export interface LocalDrive {
  readonly state: () => LocalDriveState;
  readonly subscribe: (listener: () => void) => () => void;
  /** Sends a message (opening the host and the session on first use). Resolves when the reply ends. */
  readonly send: (content: string, mode: LocalPermissionMode) => Promise<StreamOutcome | null>;
  readonly answer: (requestId: string, decision: PermissionDecision) => Promise<void>;
  readonly stop: () => void;
  /** Closes the local host (and denies anything still waiting). */
  readonly dispose: () => Promise<void>;
}

export interface LocalDriveOptions {
  readonly api: Pick<ApiClient, 'startCodeSession' | 'sendCodeMessage' | 'submitCodeToolResult'>;
  readonly tools: PlatformLocalTools;
  readonly projectId: string;
  readonly switches: CodeWorkspaceSwitches;
}

const IDLE: LocalDriveState = { status: 'idle', parts: [], permissions: [], reply: null };

export function createLocalDrive(options: LocalDriveOptions): LocalDrive {
  let state: LocalDriveState = IDLE;
  const listeners = new Set<() => void>();
  let host: LocalToolSession | null = null;
  let sessionId: string | null = null;
  let running: AbortController | null = null;

  const set = (next: Partial<LocalDriveState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  const onHostEvent = (event: LocalSessionEvent) => {
    if (event.kind !== 'permission') return;
    set({ permissions: [...state.permissions, toPermissionPart(event.request)] });
  };

  const setPart = (index: number, part: MessagePart) => {
    const parts = [...state.parts];
    parts[index] = part;
    set({ parts });
  };

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async send(content, mode) {
      if (running) return null;
      const controller = new AbortController();
      running = controller;
      set({ status: 'running', parts: [], permissions: [], reply: null });
      try {
        host ??= await options.tools.open(options.projectId, onHostEvent);
        await host.setMode(mode);
        sessionId ??= (
          await options.api.startCodeSession(options.projectId, {
            ...startSessionRequest(options.switches, { local: true }),
            permissionMode: mode,
          })
        ).id;
        const outcome = await runLocalTurn({
          api: options.api,
          sessionId,
          content,
          tools: host,
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === 'message.part') setPart(event.index, event.part);
          },
        });
        const message = outcome.kind === 'error' ? outcome.partial : outcome.message;
        set({
          status: outcome.kind === 'error' ? 'failed' : outcome.kind,
          parts: message?.parts ?? state.parts,
          reply: outcome.kind === 'completed' ? outcome.message.content : null,
        });
        return outcome;
      } catch {
        set({ status: 'failed' });
        return null;
      } finally {
        running = null;
      }
    },
    async answer(requestId, decision) {
      const pending = state.permissions.find((part) => part.id === requestId && part.status === 'pending');
      if (!pending || !host) return;
      set({ permissions: state.permissions.map((part) => (part === pending ? answeredPart(part, decision) : part)) });
      await host.answer(requestId, decision);
    },
    stop() {
      running?.abort();
    },
    async dispose() {
      running?.abort();
      const closing = host;
      host = null;
      sessionId = null;
      listeners.clear();
      await closing?.close().catch(() => undefined);
    },
  };
}
