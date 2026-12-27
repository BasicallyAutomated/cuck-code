/**
 * The kit's RealtimeTransport over an in-memory link that behaves like a network: frames arrive a turn later, a drop
 * loses whatever is in flight and everything sent while down, and the link reconnects by itself. It passes the
 * conformance suite; the naive client (no offsets) does not, which is the suite's negative control here.
 */
import { describe, expect, it } from 'vitest';
import type { RealtimeAction, RealtimeState } from '../adapters/transport.ts';
import { realtimeTransportConformance } from '../adapters/conformance/realtime.ts';
import { createRealtimeTransport, type RealtimeLink, type RealtimeLinkFrame } from './realtime.ts';

const KEPT = 64;

/** One source's log: chunks numbered by the characters before them, the oldest dropped past KEPT. */
interface Source {
  chunks: { readonly offset: number; readonly data: string }[];
  base: number;
  head: number;
  exit: number | null | undefined;
  inputs: string;
}

class MemoryServer {
  readonly sources = new Map<string, Source>();
  /** The one client connection's delivery (null while down). */
  deliver: ((frame: RealtimeLinkFrame) => void) | null = null;

  open(channel: string): void {
    this.sources.set(channel, { chunks: [], base: 0, head: 0, exit: undefined, inputs: '' });
  }

  write(channel: string, data: string): void {
    const source = this.sources.get(channel);
    if (source === undefined) throw new Error('no source');
    const offset = source.head;
    source.chunks.push({ offset, data });
    source.head += data.length;
    while (source.chunks.length > 1 && source.head - (source.chunks[0]?.offset ?? 0) > KEPT) {
      source.chunks.shift();
      source.base = source.chunks[0]?.offset ?? source.head;
    }
    this.deliver?.({ kind: 'event', channel, after: offset, offset: source.head, payload: { data } });
  }

  end(channel: string, exitCode: number | null): void {
    const source = this.sources.get(channel);
    if (source === undefined) throw new Error('no source');
    source.exit = exitCode;
    this.deliver?.({ kind: 'end', channel, offset: source.head, detail: { exitCode } });
  }

  attach(channel: string, fromOffset: number | null, send: (frame: RealtimeLinkFrame) => void): void {
    const source = this.sources.get(channel);
    if (source === undefined) {
      send({ kind: 'gone', channel });
      return;
    }
    if (fromOffset !== null) {
      let from = fromOffset;
      if (from < source.base || from > source.head) {
        from = from < source.base ? source.base : source.head;
        send({ kind: 'reset', channel, offset: from });
      }
      for (const chunk of source.chunks) {
        const end = chunk.offset + chunk.data.length;
        if (end <= from) continue;
        const start = Math.max(from, chunk.offset);
        send({
          kind: 'event',
          channel,
          after: start,
          offset: end,
          payload: { data: chunk.data.slice(start - chunk.offset) },
        });
      }
    }
    if (source.exit !== undefined)
      send({ kind: 'end', channel, offset: source.head, detail: { exitCode: source.exit } });
  }
}

/** The client side: a link over MemoryServer with a network's timing. */
function memoryLink(server: MemoryServer) {
  let state: RealtimeState = 'connecting';
  let generation = 0;
  const frames = new Set<(frame: RealtimeLinkFrame) => void>();
  const states = new Set<(state: RealtimeState) => void>();
  const setState = (next: RealtimeState): void => {
    state = next;
    for (const listener of states) listener(next);
  };
  const connect = (): void => {
    const mine = ++generation;
    setTimeout(() => {
      if (mine !== generation) return;
      server.deliver = (frame) => {
        // A turn later, and only on the connection it was sent on.
        setTimeout(() => {
          if (mine !== generation) return;
          for (const listener of frames) listener(frame);
        }, 0);
      };
      setState('open');
    }, 5);
  };
  connect();
  const link: RealtimeLink = {
    state: () => state,
    attach: (channel, from) => {
      const deliver = server.deliver;
      if (deliver !== null) server.attach(channel, from, deliver);
    },
    detach: () => undefined,
    send: (action) => {
      const payload = action.payload as { readonly data?: unknown };
      const source = server.sources.get(action.channel);
      if (state === 'open' && source && action.type === 'input' && typeof payload.data === 'string') {
        source.inputs += payload.data;
      }
    },
    onFrame: (listener) => {
      frames.add(listener);
      return () => frames.delete(listener);
    },
    onState: (listener) => {
      states.add(listener);
      return () => states.delete(listener);
    },
  };
  return {
    link,
    state: () => state,
    drop: () => {
      generation += 1;
      server.deliver = null;
      setState('reconnecting');
      setTimeout(connect, 10);
    },
  };
}

async function waitFor(check: () => boolean): Promise<void> {
  while (!check()) await new Promise((resolve) => setTimeout(resolve, 2));
}

realtimeTransportConformance('the kit transport over an in-memory link', () => {
  const server = new MemoryServer();
  const net = memoryLink(server);
  const transport = createRealtimeTransport(net.link);
  let next = 0;
  return Promise.resolve({
    transport,
    open: async () => {
      await waitFor(() => net.state() === 'open');
      const channel = `terminal:${String((next += 1))}`;
      server.open(channel);
      return channel;
    },
    write: (channel, text) => {
      server.write(channel, text);
      return new Promise<void>((resolve) => setTimeout(resolve, 1));
    },
    end: (channel, exitCode) => {
      server.end(channel, exitCode);
      return Promise.resolve();
    },
    drop: net.drop,
    down: () => waitFor(() => net.state() !== 'open'),
    reconnected: () => waitFor(() => net.state() === 'open'),
    keptChars: KEPT,
    unknownChannel: () => 'terminal:nope',
    replayFrom: (channel, offset) => {
      const deliver = server.deliver;
      if (deliver !== null) server.attach(channel, offset, deliver);
      return new Promise<void>((resolve) => setTimeout(resolve, 5));
    },
    inputs: (channel) => Promise.resolve(server.sources.get(channel)?.inputs ?? ''),
    cleanup: () => {
      transport.dispose();
      return Promise.resolve();
    },
  });
});

describe('negative control: a client without offsets', () => {
  it('loses or repeats output across the same drops', async () => {
    const server = new MemoryServer();
    const net = memoryLink(server);
    await waitFor(() => net.state() === 'open');
    server.open('t');
    let text = '';
    net.link.onFrame((frame) => {
      if (frame.kind === 'event') text += (frame.payload as { readonly data: string }).data;
    });
    // Reattach "from now" after every reconnect, the way a client without offsets would.
    net.link.onState((state) => {
      if (state === 'open') net.link.attach('t', null);
    });
    let written = '';
    for (let n = 1; n <= 60; n += 1) {
      written += `n${String(n)}\r\n`;
      server.write('t', `n${String(n)}\r\n`);
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (n % 15 === 0) {
        net.drop();
        written += 'lost\r\n';
        server.write('t', 'lost\r\n');
        await waitFor(() => net.state() === 'open');
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(text).not.toBe(written);
    expect(text.length).toBeLessThan(written.length);
  });

  it('a second subscriber to one channel is refused', () => {
    const net = memoryLink(new MemoryServer());
    const transport = createRealtimeTransport(net.link);
    transport.subscribe('a', 0, { event: () => undefined });
    expect(() => transport.subscribe('a', 0, { event: () => undefined })).toThrow(/already has a subscriber/);
    transport.dispose();
  });

  it('keeps one queued copy per action id', async () => {
    const sent: RealtimeAction[] = [];
    const net = memoryLink(new MemoryServer());
    const link: RealtimeLink = { ...net.link, send: (action) => sent.push(action) };
    const transport = createRealtimeTransport(link);
    const action: RealtimeAction = { channel: 'a', type: 'input', payload: { data: 'x' }, id: 'one' };
    await Promise.all([transport.send(action), transport.send(action)]);
    expect(sent).toEqual([action]);
    transport.dispose();
  });
});
