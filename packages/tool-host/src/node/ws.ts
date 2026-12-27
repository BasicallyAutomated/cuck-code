/**
 * A WebSocket as a `FrameChannel` (the `ws` package's socket, or anything shaped like it): one JSON text message
 * per frame. The app's code server uses it to carry the tool-host protocol and the terminal resume frames
 * (../wire/terminal.ts) over its WebSocket.
 */
import type { FrameChannel } from '../wire/channel.ts';

/** The part of `ws`'s `WebSocket` this needs. */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  on(event: 'message', listener: (data: { toString(): string }) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  once(event: 'open', listener: () => void): unknown;
}

const CONNECTING = 0;
const OPEN = 1;

export function webSocketChannel(socket: WebSocketLike): FrameChannel {
  const queued: string[] = [];
  const frames: ((frame: string) => void)[] = [];
  const closes: (() => void)[] = [];
  let closed = false;
  const finish = (): void => {
    if (closed) return;
    closed = true;
    for (const listener of closes) listener();
  };
  socket.on('message', (data) => {
    const text = data.toString();
    for (const listener of frames) listener(text);
  });
  socket.on('close', finish);
  socket.on('error', finish);
  if (socket.readyState === CONNECTING) {
    socket.once('open', () => {
      for (const frame of queued.splice(0)) socket.send(frame);
    });
  }
  return {
    send(frame) {
      if (closed) return;
      if (socket.readyState === CONNECTING) queued.push(frame);
      else if (socket.readyState === OPEN) socket.send(frame);
    },
    onFrame(listener) {
      frames.push(listener);
    },
    onClose(listener) {
      closes.push(listener);
    },
    close() {
      socket.close();
      finish();
    },
  };
}
