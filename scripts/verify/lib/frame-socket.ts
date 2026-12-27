/**
 * A worker connection (tool-host's `WorkerSocket`) over a plain TCP socket, for verify-self-upgrade: the engine in
 * its container and the worker on the machine talk through it, so killing or replacing the engine's container
 * drops a real connection. Frames are `[kind: 1 byte][length: 4 bytes, big-endian][payload]`, kind 1 text, 2 binary.
 * Node built-ins only (the engine's image has no node_modules beyond the workspace packages).
 */
import type { Socket } from 'node:net';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/index.ts';

const TEXT = 1;
const BINARY = 2;
const MAX_FRAME = 64 * 1024 * 1024;

export function frameSocket(socket: Socket): WorkerSocket {
  const texts: ((frame: string) => void)[] = [];
  const binaries: ((bytes: Uint8Array) => void)[] = [];
  const closes: (() => void)[] = [];
  let buffered = Buffer.alloc(0);
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    for (const listener of closes) listener();
  };
  socket.on('data', (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 5) {
      const kind = buffered[0];
      const length = buffered.readUInt32BE(1);
      if (length > MAX_FRAME) {
        socket.destroy();
        return;
      }
      if (buffered.length < 5 + length) return;
      const payload = buffered.subarray(5, 5 + length);
      buffered = buffered.subarray(5 + length);
      if (kind === TEXT) {
        const text = payload.toString('utf8');
        for (const listener of texts) listener(text);
      } else if (kind === BINARY) {
        const bytes = new Uint8Array(payload);
        for (const listener of binaries) listener(bytes);
      }
    }
  });
  socket.on('close', close);
  socket.on('error', () => {
    socket.destroy();
  });
  const write = (kind: number, payload: Uint8Array): Promise<void> => {
    if (closed || socket.destroyed) return Promise.reject(new Error('socket closed'));
    const head = Buffer.alloc(5);
    head[0] = kind;
    head.writeUInt32BE(payload.length, 1);
    return new Promise((resolve, reject) => {
      socket.write(Buffer.concat([head, payload]), (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  };
  return {
    sendText: (frame) => write(TEXT, Buffer.from(frame, 'utf8')),
    sendBinary: (bytes) => write(BINARY, bytes),
    onText: (listener) => void texts.push(listener),
    onBinary: (listener) => void binaries.push(listener),
    onClose: (listener) => void closes.push(listener),
    close: () => {
      socket.destroy();
    },
  };
}
