/**
 * A1.12: a terminal reattached after a dropped WebSocket shows every byte once. The proof drives a real shell
 * through the Node host, serves its terminal log over a real WebSocket server, and drops the connection again and
 * again while the shell prints; the negative controls run the same scenario with a client that has no offsets.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import type { HostEvent } from '../src/protocol/tools.ts';
import { createNodeToolHost, webSocketChannel, type NodeToolHost } from '../src/node/index.ts';
import { ResumableTerminal, serveTerminals, TerminalLogs, type TerminalServerFrame } from '../src/wire/index.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const windows = process.platform === 'win32';

describe('TerminalLogs (offsets, replay, reset)', () => {
  function source() {
    const listeners = new Set<(event: HostEvent) => void>();
    return {
      subscribe: (listener: (event: HostEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      emit: (event: HostEvent) => {
        for (const listener of listeners) listener(event);
      },
    };
  }
  const out = (data: string): HostEvent => ({ kind: 'pty.output', ptyId: 'p', data });

  it('numbers chunks by the characters before them and replays from an offset', () => {
    const src = source();
    const logs = new TerminalLogs(src);
    src.emit(out('abc'));
    src.emit(out('de'));
    expect(logs.head('p')).toBe(5);
    const frames: TerminalServerFrame[] = [];
    const off = logs.attach('p', 3, (frame) => frames.push(frame));
    expect(frames).toEqual([{ type: 'term.output', ptyId: 'p', offset: 3, data: 'de' }]);
    src.emit(out('f'));
    expect(frames.at(-1)).toEqual({ type: 'term.output', ptyId: 'p', offset: 5, data: 'f' });
    off();
    src.emit(out('g'));
    expect(frames).toHaveLength(2);
  });

  it('null means live only; an unknown terminal is an error', () => {
    const src = source();
    const logs = new TerminalLogs(src);
    src.emit(out('old'));
    const frames: TerminalServerFrame[] = [];
    logs.attach('p', null, (frame) => frames.push(frame));
    expect(frames).toEqual([]);
    src.emit(out('new'));
    expect(frames).toEqual([{ type: 'term.output', ptyId: 'p', offset: 3, data: 'new' }]);
    const missing: TerminalServerFrame[] = [];
    logs.attach('nope', 0, (frame) => missing.push(frame));
    expect(missing).toEqual([{ type: 'term.error', ptyId: 'nope', code: 'not_found' }]);
  });

  it('answers a reset when the offset was pruned, and when it is past the end', () => {
    const src = source();
    const logs = new TerminalLogs(src, { maxChars: 6 });
    for (const piece of ['aaaa', 'bbbb', 'cccc']) src.emit(out(piece));
    // kept: bbbb cccc? 8 > 6 so aaaa then (12-4=8>6) bbbb dropped too: only cccc stays
    const pruned: TerminalServerFrame[] = [];
    logs.attach('p', 0, (frame) => pruned.push(frame));
    expect(pruned[0]).toEqual({ type: 'term.reset', ptyId: 'p', offset: 8 });
    expect(pruned[1]).toEqual({ type: 'term.output', ptyId: 'p', offset: 8, data: 'cccc' });
    const ahead: TerminalServerFrame[] = [];
    logs.attach('p', 99, (frame) => ahead.push(frame));
    expect(ahead).toEqual([{ type: 'term.reset', ptyId: 'p', offset: 12 }]);
  });

  it('replays the exit to a late attach, then forgets the log after the retention', () => {
    const src = source();
    const later: (() => void)[] = [];
    const logs = new TerminalLogs(src, { later: (run) => later.push(run) });
    src.emit(out('bye'));
    src.emit({ kind: 'pty.exit', ptyId: 'p', exitCode: 3 });
    const frames: TerminalServerFrame[] = [];
    logs.attach('p', 0, (frame) => frames.push(frame));
    expect(frames.at(-1)).toEqual({ type: 'term.exit', ptyId: 'p', offset: 3, exitCode: 3 });
    later[0]?.();
    expect(logs.has('p')).toBe(false);
  });
});

interface Rig {
  readonly host: NodeToolHost;
  readonly logs: TerminalLogs;
  readonly wss: WebSocketServer;
  readonly url: string;
  readonly sockets: Set<WebSocket>;
  readonly dir: string;
  /** Connections terminated so far. */
  readonly drops: number;
  /** Terminates every open server-side connection (a network drop). */
  dropAll(): void;
  stop(): Promise<void>;
}

async function rig(): Promise<Rig> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'term-resume-'));
  const host = await createNodeToolHost({ root: dir, permissions: { mode: 'bypass', allowBypass: true } });
  const logs = new TerminalLogs(host);
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  const sockets = new Set<WebSocket>();
  wss.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    serveTerminals(logs, webSocketChannel(socket));
  });
  await new Promise<void>((resolve) => wss.once('listening', resolve));
  const address = wss.address();
  if (address === null || typeof address === 'string') throw new Error('unexpected address');
  const state = { drops: 0 };
  return {
    host,
    logs,
    get drops() {
      return state.drops;
    },
    wss,
    url: `ws://127.0.0.1:${String(address.port)}`,
    sockets,
    dir,
    dropAll: () => {
      for (const socket of sockets) {
        state.drops += 1;
        socket.terminate();
      }
    },
    stop: async () => {
      for (const socket of sockets) socket.terminate();
      await new Promise<void>((resolve) => {
        wss.close(() => {
          resolve();
        });
      });
      logs.dispose();
      await host.dispose();
      // Windows: the killed cmd.exe can hold its cwd a moment longer (EBUSY); rm retries those.
      await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    },
  };
}

const LINES = 300;
/**
 * What the shell is told to run: 300 numbered lines, ~10 ms apart, then a marker that the echoed command line itself
 * does not contain (the marker is computed). POSIX: the host's `sh -i`. Windows: the host's `cmd.exe` over pipes, which
 * starts PowerShell for the loop (cmd has no sleep finer than a second).
 */
const SCRIPT = windows
  ? `powershell -NoProfile -NonInteractive -Command "1..${String(LINES)} | ForEach-Object { 'n' + $_; Start-Sleep -Milliseconds 10 }; 'finished-' + (40+2)"\r\n`
  : `for i in $(seq 1 ${String(LINES)}); do echo n$i; sleep 0.01; done; echo finished-$((40+2))\n`;

function numbers(text: string): number[] {
  return [...text.matchAll(/^n(\d+)\r?$/gm)].map((match) => Number(match[1]));
}

async function runScenario(
  rigInstance: Rig,
  start: (ptyId: string, received: { text: string }) => { stop: () => void },
): Promise<{ readonly text: string; readonly ptyId: string; readonly truth: string }> {
  const opened = await rigInstance.host.call({ id: 'open', tool: 'pty.open', input: { cols: 80, rows: 24 } });
  if (!opened.ok) throw new Error('pty.open failed');
  const ptyId = (opened.output as { ptyId: string }).ptyId;
  rigInstance.logs.track(ptyId);
  const received = { text: '' };
  // An in-process probe sees the shell finish, whatever the client under test did.
  let finished = false;
  let probeText = '';
  rigInstance.logs.attach(ptyId, 0, (frame) => {
    if (frame.type !== 'term.output') return;
    probeText += frame.data;
    if (probeText.includes('finished-42')) finished = true;
  });
  const client = start(ptyId, received);
  await rigInstance.host.call({ id: 'in', tool: 'pty.input', input: { ptyId, data: SCRIPT } });
  const deadline = Date.now() + 30_000;
  const dropper = setInterval(() => {
    rigInstance.dropAll();
  }, 120);
  try {
    while (!(finished as boolean) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    clearInterval(dropper);
  }
  expect(finished).toBe(true);
  // Quiet network again: the last reconnect delivers what is left.
  await new Promise((resolve) => setTimeout(resolve, 600));
  client.stop();
  // `truth`: everything the shell printed, as an in-process attach from offset 0 saw it (no network in between).
  return { text: received.text, ptyId, truth: probeText };
}

let active: Rig | null = null;
afterEach(async () => {
  await active?.stop();
  active = null;
});

describe(`terminal resume over a dropped WebSocket (A1.12, ${windows ? 'cmd.exe' : 'sh'})`, () => {
  it('shows every line exactly once across repeated drops (offset + resume)', async () => {
    const r = (active = await rig());
    let reconnects = 0;
    const { text, ptyId, truth } = await runScenario(r, (ptyId, received) => {
      const terminal = new ResumableTerminal({
        ptyId,
        connect: () => {
          reconnects += 1;
          return webSocketChannel(new WebSocket(r.url));
        },
        onData: (data) => {
          received.text += data;
        },
        backoffMs: () => 20,
      });
      return {
        stop: () => {
          terminal.close();
        },
      };
    });
    expect(r.drops, 'connections dropped').toBeGreaterThan(5);
    expect(reconnects, 'connections made').toBeGreaterThan(5);
    const seen = numbers(text);
    expect(seen).toEqual(Array.from({ length: LINES }, (_, index) => index + 1));
    expect(text).toContain('finished-42');
    // The client's offset is exactly the log's head: nothing is missing and nothing is extra.
    expect(text.length).toBe(r.logs.head(ptyId) ?? -1);
    // And it is the very same text, character for character, as the shell printed it.
    expect(text).toBe(truth);
  }, 40_000);

  /** The naive client: no offsets. `resumeFrom` is what it asks for after a drop. */
  function naiveClient(r: Rig, resumeFrom: 0 | null) {
    return (ptyId: string, received: { text: string }) => {
      let stopped = false;
      const connect = (): void => {
        if (stopped) return;
        const channel = webSocketChannel(new WebSocket(r.url));
        channel.onFrame((frame) => {
          const parsed = JSON.parse(frame) as TerminalServerFrame;
          if (parsed.type === 'term.output') received.text += parsed.data;
        });
        channel.onClose(() => {
          if (!stopped) setTimeout(connect, 20);
        });
        channel.send(JSON.stringify({ type: 'term.attach', ptyId, fromOffset: first ? null : resumeFrom }));
        first = false;
      };
      let first = true;
      connect();
      return {
        stop: () => {
          stopped = true;
        },
      };
    };
  }

  it('negative control: a client that resumes from "now" loses lines', async () => {
    const r = (active = await rig());
    const { text, truth } = await runScenario(r, naiveClient(r, null));
    const seen = numbers(text);
    expect(seen.length).toBeLessThan(LINES);
    expect(text.length).toBeLessThan(truth.length);
  }, 40_000);

  it('negative control: a client that replays from the start repeats lines', async () => {
    const r = (active = await rig());
    const { text, truth } = await runScenario(r, naiveClient(r, 0));
    const seen = numbers(text);
    expect(new Set(seen).size).toBeLessThan(seen.length);
    expect(text.length).toBeGreaterThan(truth.length);
  }, 40_000);
});
