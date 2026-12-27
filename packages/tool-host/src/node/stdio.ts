/**
 * NDJSON over Node streams: a host serving on its own stdin/stdout (`tool-host --stdio`, how the CLI, a sandbox
 * supervisor or the conformance suite drives a host in another process — or another language), and a client that
 * spawns such a host.
 */
import { spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { DEFAULT_LIMITS } from '../protocol/limits.ts';
import type { ToolHost } from '../host/types.ts';
import { LineSplitter, type FrameChannel } from '../wire/channel.ts';
import { connectToolHost, type ConnectOptions, type RemoteToolHost } from '../wire/client.ts';
import { serveToolHost } from '../wire/server.ts';

/** A channel over a readable (frames in) and a writable (frames out). */
export function nodeStreamChannel(
  input: Readable,
  output: Writable,
  maxFrameBytes = DEFAULT_LIMITS.maxFrameBytes,
): FrameChannel {
  const splitter = new LineSplitter(maxFrameBytes);
  const frames: ((frame: string) => void)[] = [];
  const closes: (() => void)[] = [];
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const listener of closes) listener();
  };
  input.on('data', (chunk: Buffer | string) => {
    let lines: string[];
    try {
      lines = splitter.push(
        typeof chunk === 'string' ? chunk : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
      );
    } catch {
      output.write(
        `${JSON.stringify({ type: 'error', error: { code: 'protocol_error', message: 'frame too large' } })}\n`,
      );
      return;
    }
    for (const line of lines) for (const listener of frames) listener(line);
  });
  input.on('end', close);
  input.on('close', close);
  output.on('error', close);
  return {
    send(frame) {
      if (!closed) output.write(`${frame}\n`);
    },
    onFrame(listener) {
      frames.push(listener);
    },
    onClose(listener) {
      closes.push(listener);
    },
    close() {
      close();
      output.end();
    },
  };
}

/** Serves `host` on this process's stdin/stdout until the client shuts it down. */
export function serveStdio(host: ToolHost): Promise<void> {
  return new Promise((resolve) => {
    serveToolHost(host, nodeStreamChannel(process.stdin, process.stdout), {
      onClose: () => {
        void host.dispose().then(resolve);
      },
    });
  });
}

/** Starts a host process (any language) speaking the protocol on its stdio, and connects to it. */
export async function spawnToolHost(
  command: string,
  args: readonly string[],
  options: ConnectOptions & { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> } = {},
): Promise<RemoteToolHost> {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const channel = nodeStreamChannel(child.stdout, child.stdin);
  child.once('exit', () => {
    channel.close();
  });
  const remote = await connectToolHost(channel, options);
  return {
    ...remote,
    close() {
      remote.close();
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGTERM');
      }, 1_000).unref();
    },
  };
}
