/**
 * A non-TTY exec with stdin attached, over the engine's hijacked attach stream: raw bytes go in as the process's
 * stdin, its stdout comes back demultiplexed (./demux.ts) and its stderr separately. The preview port forward
 * (./forward.ts) is the one user: a small bridge inside the sandbox pipes stdin/stdout to 127.0.0.1:<port>, so the
 * sandbox needs no network for its dev server or game server to be reached.
 */
import type { Duplex } from 'node:stream';
import { StreamDemuxer } from './demux.ts';

export interface RawExecSpec {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly user: string;
  readonly env: readonly string[];
}

export interface RawSession {
  readonly execId: string;
  /** Writes stdin bytes; false when the stream's buffer is full (wait for `onDrain`). */
  write(bytes: Buffer): boolean;
  onDrain(listener: () => void): void;
  /** Half-closes stdin: the process reads end-of-file, its output keeps coming. */
  endInput(): void;
  onData(listener: (bytes: Buffer) => void): void;
  onStderr(listener: (bytes: Buffer) => void): void;
  /** The attach ended (the process exited, the sandbox stopped, or `end()`). Called once. */
  onEnd(listener: () => void): void;
  /** Closes both directions now. */
  end(): void;
}

export function rawSession(execId: string, stream: Duplex, head: Buffer): RawSession {
  const demuxer = new StreamDemuxer();
  const data = new Set<(bytes: Buffer) => void>();
  const stderr = new Set<(bytes: Buffer) => void>();
  const ends = new Set<() => void>();
  const pending: Buffer[] = [];
  const pendingErr: Buffer[] = [];
  let ended = false;
  const deliver = (chunk: Buffer) => {
    for (const piece of demuxer.push(chunk)) {
      if (piece.stream === 'stderr') {
        if (stderr.size === 0) pendingErr.push(piece.bytes);
        else for (const listener of stderr) listener(piece.bytes);
      } else if (data.size === 0) pending.push(piece.bytes);
      else for (const listener of data) listener(piece.bytes);
    }
    if (demuxer.broken) stream.destroy();
  };
  const finish = () => {
    if (ended) return;
    ended = true;
    for (const listener of ends) listener();
    ends.clear();
  };
  if (head.length > 0) deliver(head);
  stream.on('data', deliver);
  stream.on('end', finish);
  stream.on('close', finish);
  stream.on('error', finish);
  return {
    execId,
    write(bytes) {
      if (ended) return false;
      return stream.write(bytes);
    },
    onDrain(listener) {
      stream.once('drain', listener);
    },
    endInput() {
      if (!ended) stream.end();
    },
    onData(listener) {
      data.add(listener);
      for (const bytes of pending.splice(0)) listener(bytes);
    },
    onStderr(listener) {
      stderr.add(listener);
      for (const bytes of pendingErr.splice(0)) listener(bytes);
    },
    onEnd(listener) {
      if (ended) listener();
      else ends.add(listener);
    },
    end() {
      stream.destroy();
      finish();
    },
  };
}
