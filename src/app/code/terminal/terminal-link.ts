/**
 * The app's `RealtimeLink` (A1.12): the kit's realtime transport (`@cuckcode/ui/code`, createRealtimeTransport) over
 * the app's one realtime connection (`ApiClient.subscribe` / `sendRealtime`, api.worker's WebSocket). A terminal is
 * the channel `terminal:<projectId>:<terminalId>`:
 *
 *  - attach → the `code.terminal.attach` action; the server answers this connection with what follows the offset;
 *  - `code.terminal.output` (live, or that replay) → an event covering `(offset, offset + data.length]`;
 *    `code.terminal.reset` / `.exit` / `.gone` → reset, end and gone;
 *  - the kit's `input` and `resize` actions → `code.terminal.input` / `.resize`.
 *
 * The connection's state comes from `realtime.status`. Nobody replays the current status to a new listener, so the
 * link starts out `open` (an attach made while the connection is in fact down is dropped by the worker) and treats
 * every `open` it hears as a reconnect: the transport then attaches every terminal again, which is harmless (a repeat
 * is dropped by offset) and repairs an attach that was dropped.
 */
import type { ApiClient } from '../../../api/index.ts';
import type { ApiEvent, RealtimeStatus } from '../../../api/contract/index.ts';
import type { RealtimeLink, RealtimeLinkFrame, RealtimeState } from '@cuckcode/ui/code';

export type TerminalLinkApi = Pick<ApiClient, 'subscribe' | 'sendRealtime'>;

const PREFIX = 'terminal:';

export const terminalChannel = (projectId: string, terminalId: string): string => `${PREFIX}${projectId}:${terminalId}`;

function parseChannel(channel: string): { readonly projectId: string; readonly terminalId: string } | null {
  if (!channel.startsWith(PREFIX)) return null;
  const [projectId, terminalId, extra] = channel.slice(PREFIX.length).split(':');
  if (projectId === undefined || terminalId === undefined || extra !== undefined) return null;
  if (projectId === '' || terminalId === '') return null;
  return { projectId, terminalId };
}

const STATE: Readonly<Record<RealtimeStatus, RealtimeState>> = {
  connecting: 'connecting',
  open: 'open',
  reconnecting: 'reconnecting',
  offline: 'closed',
};

export function createTerminalLink(api: TerminalLinkApi): RealtimeLink & { readonly dispose: () => void } {
  let state: RealtimeState = 'open';
  /** terminalId → its channel (the events name only the terminal). */
  const channels = new Map<string, string>();
  const frames = new Set<(frame: RealtimeLinkFrame) => void>();
  const states = new Set<(state: RealtimeState) => void>();

  const setState = (next: RealtimeState): void => {
    state = next;
    for (const listener of states) listener(next);
  };
  const frameOf = (event: ApiEvent): RealtimeLinkFrame | null => {
    switch (event.type) {
      case 'code.terminal.output': {
        const channel = channels.get(event.terminalId);
        if (channel === undefined) return null;
        const offset = event.offset + event.data.length;
        return { kind: 'event', channel, after: event.offset, offset, payload: { data: event.data } };
      }
      case 'code.terminal.reset': {
        const channel = channels.get(event.terminalId);
        return channel === undefined ? null : { kind: 'reset', channel, offset: event.offset };
      }
      case 'code.terminal.exit': {
        const channel = channels.get(event.terminalId);
        if (channel === undefined) return null;
        return { kind: 'end', channel, offset: event.offset, detail: { exitCode: event.exitCode } };
      }
      case 'code.terminal.gone': {
        const channel = channels.get(event.terminalId);
        return channel === undefined ? null : { kind: 'gone', channel };
      }
      default:
        return null;
    }
  };

  const unsubscribe = api.subscribe((event) => {
    if (event.type === 'realtime.status') {
      const next = STATE[event.status];
      if (next === 'open' && state === 'open') setState('reconnecting');
      setState(next);
      return;
    }
    const frame = frameOf(event);
    if (frame === null) return;
    for (const listener of frames) listener(frame);
  });

  return {
    state: () => state,
    attach(channel, fromOffset) {
      const parsed = parseChannel(channel);
      if (parsed === null) {
        for (const listener of frames) listener({ kind: 'gone', channel });
        return;
      }
      channels.set(parsed.terminalId, channel);
      api.sendRealtime({ type: 'code.terminal.attach', ...parsed, fromOffset });
    },
    detach(channel) {
      const parsed = parseChannel(channel);
      if (parsed !== null && channels.get(parsed.terminalId) === channel) channels.delete(parsed.terminalId);
    },
    send(action) {
      const parsed = parseChannel(action.channel);
      if (parsed === null || typeof action.payload !== 'object' || action.payload === null) return;
      const payload = action.payload as { readonly data?: unknown; readonly cols?: unknown; readonly rows?: unknown };
      if (action.type === 'input' && typeof payload.data === 'string') {
        api.sendRealtime({ type: 'code.terminal.input', ...parsed, data: payload.data });
      } else if (action.type === 'resize' && typeof payload.cols === 'number' && typeof payload.rows === 'number') {
        api.sendRealtime({ type: 'code.terminal.resize', ...parsed, cols: payload.cols, rows: payload.rows });
      }
    },
    onFrame(listener) {
      frames.add(listener);
      return () => {
        frames.delete(listener);
      };
    },
    onState(listener) {
      states.add(listener);
      return () => {
        states.delete(listener);
      };
    },
    dispose() {
      unsubscribe();
      frames.clear();
      states.clear();
      channels.clear();
    },
  };
}
