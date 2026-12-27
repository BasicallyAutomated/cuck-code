/**
 * The client side of the wire: a remote host behind a channel, used like an in-process one. `call` sends a `call`
 * frame and resolves with its `result` (events go to `onEvent`; aborting the signal sends `cancel`); the host's
 * permission requests go to `onPermission` (default: deny).
 */
import { toolError } from '../protocol/errors.ts';
import type { HostHello, HostMessage } from '../protocol/messages.ts';
import type { PermissionDecision, PermissionRequest } from '../protocol/permissions.ts';
import type { CallEvent, HostEvent, ToolResult } from '../protocol/tools.ts';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../protocol/version.ts';
import type { IncomingCall } from '../host/types.ts';
import type { FrameChannel } from './channel.ts';

export interface RemoteToolHost {
  readonly hello: Omit<HostHello, 'type'>;
  call(
    call: IncomingCall,
    context?: { readonly signal?: AbortSignal; readonly onEvent?: (event: CallEvent) => void },
  ): Promise<ToolResult>;
  subscribe(listener: (event: HostEvent) => void): () => void;
  close(): void;
}

export interface ConnectOptions {
  readonly client?: { readonly name: string; readonly version: string };
  readonly onPermission?: (request: PermissionRequest) => Promise<PermissionDecision>;
}

interface Pending {
  readonly resolve: (result: ToolResult) => void;
  readonly onEvent: ((event: CallEvent) => void) | undefined;
}

function isMessage(value: unknown): value is HostMessage {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

export function connectToolHost(channel: FrameChannel, options: ConnectOptions = {}): Promise<RemoteToolHost> {
  const pending = new Map<string, Pending>();
  const listeners = new Set<(event: HostEvent) => void>();
  let closed = false;
  return new Promise((resolveHello, rejectHello) => {
    let hello: Omit<HostHello, 'type'> | null = null;
    const failAll = () => {
      closed = true;
      for (const entry of pending.values())
        entry.resolve({ ok: false, error: toolError('cancelled', 'the connection closed') });
      pending.clear();
    };
    channel.onClose(() => {
      failAll();
      if (!hello) rejectHello(new Error('the tool host closed the connection'));
    });
    channel.onFrame((frame) => {
      let message: unknown;
      try {
        message = JSON.parse(frame);
      } catch {
        return;
      }
      if (!isMessage(message)) return;
      switch (message.type) {
        case 'hello': {
          const { type: _type, ...rest } = message;
          hello = rest;
          resolveHello({
            hello: rest,
            call(call, context = {}) {
              if (closed)
                return Promise.resolve({ ok: false, error: toolError('cancelled', 'the connection is closed') });
              return new Promise<ToolResult>((resolve) => {
                pending.set(call.id, { resolve, onEvent: context.onEvent });
                channel.send(JSON.stringify({ type: 'call', ...call }));
                context.signal?.addEventListener(
                  'abort',
                  () => {
                    channel.send(JSON.stringify({ type: 'cancel', id: call.id }));
                  },
                  { once: true },
                );
              });
            },
            subscribe(listener) {
              listeners.add(listener);
              return () => {
                listeners.delete(listener);
              };
            },
            close() {
              if (closed) return;
              channel.send(JSON.stringify({ type: 'shutdown' }));
              failAll();
              channel.close();
            },
          });
          return;
        }
        case 'event':
          pending.get(message.id)?.onEvent?.(message.event);
          return;
        case 'result': {
          const entry = pending.get(message.id);
          pending.delete(message.id);
          entry?.resolve(
            message.ok ? { ok: true, output: message.output as never } : { ok: false, error: message.error },
          );
          return;
        }
        case 'permission.request': {
          const ask = options.onPermission ?? (() => Promise.resolve<PermissionDecision>('deny'));
          void ask(message.request).then((decision) => {
            channel.send(JSON.stringify({ type: 'permission.reply', requestId: message.request.requestId, decision }));
          });
          return;
        }
        case 'pty.output':
          for (const listener of listeners) listener({ kind: 'pty.output', ptyId: message.ptyId, data: message.data });
          return;
        case 'pty.exit':
          for (const listener of listeners)
            listener({ kind: 'pty.exit', ptyId: message.ptyId, exitCode: message.exitCode });
          return;
        case 'error':
          if (!hello) {
            rejectHello(new Error(`${message.error.code}: ${message.error.message}`));
            channel.close();
          }
          return;
      }
    });
    channel.send(
      JSON.stringify({
        type: 'hello',
        protocol: formatVersion(TOOL_PROTOCOL_VERSION),
        client: options.client ?? { name: 'tool-host-client', version: '1.0.0' },
      }),
    );
  });
}
