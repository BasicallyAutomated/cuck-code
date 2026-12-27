/**
 * Serves a ToolHost over a channel (the host side of ../protocol/messages.ts): the hello exchange, calls with
 * their events and results, cancels, permission requests answered by the client, terminal events. One client per
 * host at a time (it answers the host's permission requests).
 */
import { toolError, ToolFailure } from '../protocol/errors.ts';
import type { ClientMessage, HostMessage } from '../protocol/messages.ts';
import { hostEventMessage } from '../protocol/messages.ts';
import type { PermissionDecision } from '../protocol/permissions.ts';
import { parseClientMessage } from '../protocol/validate.ts';
import { formatVersion, isCompatible, parseVersion, TOOL_PROTOCOL_VERSION } from '../protocol/version.ts';
import type { ToolHost } from '../host/types.ts';
import type { FrameChannel } from './channel.ts';

export interface ServeOptions {
  /** Called when the client sends `shutdown` or the channel closes. */
  readonly onClose?: () => void;
}

export function serveToolHost(host: ToolHost, channel: FrameChannel, options: ServeOptions = {}): void {
  const calls = new Map<string, AbortController>();
  const permissions = new Map<string, (decision: PermissionDecision) => void>();
  let ready = false;
  let closed = false;
  const maxFrameBytes = host.hello().limits.maxFrameBytes;

  const send = (message: HostMessage): void => {
    if (closed) return;
    let frame = JSON.stringify(message);
    if (frame.length > maxFrameBytes && message.type === 'result') {
      frame = JSON.stringify({
        type: 'result',
        id: message.id,
        ok: false,
        error: toolError('too_large', 'the result exceeds maxFrameBytes', { limit: maxFrameBytes }),
      } satisfies HostMessage);
    }
    channel.send(frame);
  };

  const unsubscribe = host.subscribe((event) => {
    send(hostEventMessage(event));
  });

  host.permissions.setAsk(
    (request, signal) =>
      new Promise<PermissionDecision>((resolve) => {
        permissions.set(request.requestId, resolve);
        signal.addEventListener(
          'abort',
          () => {
            permissions.delete(request.requestId);
            resolve('deny');
          },
          { once: true },
        );
        send({ type: 'permission.request', request });
      }),
  );

  const shutdown = (): void => {
    if (closed) return;
    closed = true;
    for (const controller of calls.values()) controller.abort();
    for (const resolve of permissions.values()) resolve('deny');
    permissions.clear();
    host.permissions.setAsk(undefined);
    unsubscribe();
    options.onClose?.();
  };

  const handle = (message: ClientMessage): void => {
    if (message.type === 'hello') {
      const version = parseVersion(message.protocol);
      if (!version || !isCompatible(version)) {
        send({
          type: 'error',
          error: toolError('protocol_error', `protocol ${message.protocol} is not supported`, {
            supported: formatVersion(TOOL_PROTOCOL_VERSION),
          }),
        });
        channel.close();
        return;
      }
      ready = true;
      send({ type: 'hello', ...host.hello() });
      return;
    }
    if (!ready) {
      send({ type: 'error', error: toolError('protocol_error', 'hello first') });
      return;
    }
    switch (message.type) {
      case 'call': {
        if (calls.has(message.id)) {
          send({ type: 'result', id: message.id, ok: false, error: toolError('protocol_error', 'duplicate call id') });
          return;
        }
        const controller = new AbortController();
        calls.set(message.id, controller);
        void host
          .call(
            {
              id: message.id,
              tool: message.tool,
              input: message.input,
              ...(message.timeoutMs === undefined ? {} : { timeoutMs: message.timeoutMs }),
            },
            {
              signal: controller.signal,
              onEvent: (event) => {
                send({ type: 'event', id: message.id, event });
              },
            },
          )
          .then((result) => {
            calls.delete(message.id);
            send(
              result.ok
                ? { type: 'result', id: message.id, ok: true, output: result.output }
                : { type: 'result', id: message.id, ok: false, error: result.error },
            );
          });
        return;
      }
      case 'cancel':
        calls.get(message.id)?.abort();
        return;
      case 'permission.reply': {
        const resolve = permissions.get(message.requestId);
        permissions.delete(message.requestId);
        resolve?.(message.decision);
        return;
      }
      case 'shutdown':
        shutdown();
        channel.close();
        return;
    }
  };

  channel.onFrame((frame) => {
    try {
      handle(parseClientMessage(frame));
    } catch (error) {
      send({
        type: 'error',
        error: error instanceof ToolFailure ? error.error : toolError('protocol_error', 'bad frame'),
      });
    }
  });
  channel.onClose(shutdown);
}
