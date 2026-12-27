/**
 * Desktop local mode (`Platform.localTools`) over the eleven commands of src-tauri/src/local_mode.rs (granted to the
 * main window by src-tauri/capabilities/local-mode.json, desktop only). Loaded on first use by the adapter, so an app
 * with `CAPABILITIES.code.localMode` off never fetches this chunk.
 *
 * The webview never names a path: `grant` asks Rust to open the native folder picker. Tool calls stream their
 * command output through an IPC channel; the session's permission requests and terminal output through another.
 * Failures reject with an Error whose message is the command's code (`LocalModeErrorCode`).
 */
import { Channel, invoke } from '@tauri-apps/api/core';
import type { AuditEntry } from '../../../packages/tool-host/src/policy/audit.ts';
import type { CallEvent, HostHello, ToolResult } from '../../../packages/tool-host/src/protocol/index.ts';
import type {
  LocalFolder,
  LocalModeErrorCode,
  LocalSessionEvent,
  LocalToolSession,
  PlatformLocalTools,
} from '../types.ts';

const ERROR_CODES: readonly LocalModeErrorCode[] = [
  'not-enabled',
  'no-grant',
  'folder-missing',
  'too-broad',
  'no-session',
  'invalid',
  'failed',
];

/** A command's rejection (a code string) as an Error; anything unexpected is `failed`. */
function toLocalError(reason: unknown): Error {
  return new Error(ERROR_CODES.find((known) => known === reason) ?? 'failed');
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (reason) {
    throw toLocalError(reason);
  }
}

interface OpenedSession {
  readonly handle: string;
  readonly hello: Omit<HostHello, 'type'>;
}

function session(handle: string, hello: Omit<HostHello, 'type'>): LocalToolSession {
  return {
    hello,
    call: async (toolCall, options = {}) => {
      const channel = new Channel<CallEvent>((event) => {
        options.onEvent?.(event);
      });
      const onAbort = () => {
        void call<null>('local_cancel', { handle, callId: toolCall.id }).catch(() => undefined);
      };
      options.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        return await call<ToolResult>('local_call', {
          handle,
          call: {
            id: toolCall.id,
            tool: toolCall.tool,
            input: toolCall.input,
            ...(toolCall.timeoutMs === undefined ? {} : { timeoutMs: toolCall.timeoutMs }),
          },
          onEvent: channel,
        });
      } finally {
        options.signal?.removeEventListener('abort', onAbort);
      }
    },
    answer: (requestId, decision) =>
      call<null>('local_permission_reply', { handle, requestId, decision }).then(() => undefined),
    setMode: (mode) => call<null>('local_set_mode', { handle, mode }).then(() => undefined),
    audit: () => call<readonly AuditEntry[]>('local_audit', { handle }),
    close: () => call<null>('local_close', { handle }).then(() => undefined),
  };
}

export function createTauriLocalTools(): PlatformLocalTools {
  return {
    folders: () => call<readonly LocalFolder[]>('local_folders'),
    grant: (projectId, title) => call<LocalFolder | null>('local_grant_folder', { projectId, title }),
    revoke: (projectId) => call<null>('local_revoke_folder', { projectId }).then(() => undefined),
    configure: (projectId, settings) => call<LocalFolder>('local_configure', { projectId, settings }),
    open: async (projectId, onEvent) => {
      const channel = new Channel<LocalSessionEvent>((event) => {
        onEvent(event);
      });
      const opened = await call<OpenedSession>('local_open', { projectId, onEvent: channel });
      return session(opened.handle, opened.hello);
    },
  };
}
