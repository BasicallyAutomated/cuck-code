/**
 * WebSocketRealtime: the CSP allowlist, hello with token and resume cursor, backoff with jitter, heartbeat,
 * resync, the 4401 path (L.13: re-ask where the engine is, never refresh) and stop — against fake sockets and fake
 * timers (no server needed).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiEvent, RealtimeClientFrame } from '../../../src/api/contract/index.ts';
import {
  WebSocketRealtime,
  backoffDelay,
  connectAllowed,
  realtimeUrl,
  type SocketLike,
} from '../../../src/api/worker/realtime-socket.ts';
import { generateThread, MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';

class FakeSocket implements SocketLike {
  readonly sent: RealtimeClientFrame[] = [];
  closed: { code?: number } | undefined;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: { readonly code: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as RealtimeClientFrame);
  }
  close(code?: number): void {
    this.closed = code === undefined ? {} : { code };
  }
  open(): void {
    this.onopen?.({});
  }
  receive(frame: unknown): void {
    this.onmessage?.({ data: typeof frame === 'string' ? frame : JSON.stringify(frame) });
  }
  drop(code = 1006): void {
    this.onclose?.({ code });
  }
}

const URL_OK = 'wss://api.example.test/v1/realtime';
const HEARTBEAT = { intervalMs: 1_000, timeoutMs: 500 };
const BACKOFF = { baseMs: 100, maxMs: 1_000 };

function setup(
  overrides: {
    readonly url?: string;
    readonly token?: () => string | null;
    readonly reacquire?: (realtime: WebSocketRealtime) => Promise<boolean>;
    readonly origins?: readonly string[];
  } = {},
) {
  const sockets: FakeSocket[] = [];
  const events: ApiEvent[] = [];
  const realtime: WebSocketRealtime = new WebSocketRealtime({
    url: overrides.url ?? URL_OK,
    allowedOrigins: overrides.origins ?? ['https://api.example.test'],
    selfOrigin: 'https://app.example.test',
    connect: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    token: overrides.token ?? (() => 'launch-1'),
    reacquire: (): Promise<boolean> => (overrides.reacquire ? overrides.reacquire(realtime) : Promise.resolve(false)),
    sink: (event) => events.push(event),
    random: () => 0.5,
    backoff: BACKOFF,
    heartbeat: HEARTBEAT,
  });
  const statuses = () => events.flatMap((event) => (event.type === 'realtime.status' ? [event.status] : []));
  const last = () => {
    const socket = sockets.at(-1);
    if (!socket) throw new Error('no socket');
    return socket;
  };
  return { realtime, sockets, events, statuses, last };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('helpers', () => {
  it('derives the socket URL from the API base', () => {
    expect(realtimeUrl('https://api.example.test/prefix/', '/v1/realtime')).toBe(
      'wss://api.example.test/prefix/v1/realtime',
    );
    expect(realtimeUrl('http://localhost:8080', '/v1/realtime')).toBe('ws://localhost:8080/v1/realtime');
  });

  it('allows only what the CSP connect-src allows (API_ORIGINS, their ws equivalents, self)', () => {
    expect(connectAllowed(URL_OK, ['https://api.example.test'], null)).toBe(true);
    expect(connectAllowed(URL_OK, ['wss://api.example.test'], null)).toBe(true);
    expect(connectAllowed(URL_OK, [], 'https://api.example.test')).toBe(true);
    expect(connectAllowed(URL_OK, [], null)).toBe(false);
    expect(connectAllowed(URL_OK, ['https://other.example.test'], 'https://app.example.test')).toBe(false);
    expect(connectAllowed('wss://api.example.test:8443/x', ['https://api.example.test'], null)).toBe(false);
    expect(connectAllowed('https://api.example.test/v1', ['https://api.example.test'], null)).toBe(false);
    expect(connectAllowed('not a url', ['https://api.example.test'], null)).toBe(false);
  });

  it('backs off exponentially up to the cap, with jitter in [0.5, 1)', () => {
    expect(backoffDelay(0, 0, BACKOFF)).toBe(50);
    expect(backoffDelay(0, 0.999, BACKOFF)).toBe(100);
    expect(backoffDelay(3, 0, BACKOFF)).toBe(400);
    expect(backoffDelay(10, 0, BACKOFF)).toBe(500);
  });
});

describe('connection', () => {
  it('says hello with the token, opens on ready, and forwards events with their cursor', () => {
    const t = setup();
    t.realtime.start();
    expect(t.statuses()).toEqual(['connecting']);
    t.last().open();
    expect(t.last().sent).toEqual([{ kind: 'hello', token: 'launch-1', cursor: null }]);
    t.last().receive({ kind: 'ready', cursor: null });
    expect(t.realtime.status).toBe('open');
    const message = generateThread(1, 2, MOCK_CONVERSATION_IDS.welcome)[1];
    t.last().receive({ kind: 'event', cursor: 'c-7', event: { type: 'message.created', message } });
    expect(t.events.at(-1)).toEqual({ type: 'message.created', message });
    expect(t.realtime.cursor).toBe('c-7');
  });

  it('drops invalid frames without closing', () => {
    const t = setup();
    t.realtime.start();
    t.last().open();
    t.last().receive({ kind: 'ready', cursor: null });
    const before = t.events.length;
    t.last().receive('not json');
    t.last().receive({ kind: 'event', cursor: 'c', event: { type: 'typing' } });
    expect(t.events).toHaveLength(before);
    expect(t.last().closed).toBeUndefined();
  });

  it('reconnects with backoff and resumes from the last cursor', () => {
    const t = setup();
    t.realtime.start();
    t.last().open();
    t.last().receive({ kind: 'ready', cursor: null });
    t.last().receive({ kind: 'event', cursor: 'c-1', event: { type: 'presence', personId: 'p', presence: 'away' } });
    t.last().drop();
    expect(t.realtime.status).toBe('reconnecting');
    vi.advanceTimersByTime(74);
    expect(t.sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(t.sockets).toHaveLength(2);
    t.last().open();
    expect(t.last().sent[0]).toEqual({ kind: 'hello', token: 'launch-1', cursor: 'c-1' });
    // A second failure in a row waits longer.
    t.last().drop();
    vi.advanceTimersByTime(149);
    expect(t.sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(t.sockets).toHaveLength(3);
    // `ready` resets the backoff.
    t.last().open();
    t.last().receive({ kind: 'ready', cursor: 'c-1' });
    t.last().drop();
    vi.advanceTimersByTime(75);
    expect(t.sockets).toHaveLength(4);
  });

  it('replaces a connection that stops answering heartbeats', () => {
    const t = setup();
    t.realtime.start();
    t.last().open();
    t.last().receive({ kind: 'ready', cursor: null });
    vi.advanceTimersByTime(HEARTBEAT.intervalMs);
    expect(t.last().sent.at(-1)).toEqual({ kind: 'ping' });
    t.last().receive({ kind: 'pong' });
    vi.advanceTimersByTime(HEARTBEAT.intervalMs + HEARTBEAT.timeoutMs - 1);
    expect(t.last().closed).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(t.sockets[0]?.closed).toEqual({ code: 4000 });
    expect(t.realtime.status).toBe('reconnecting');
    vi.advanceTimersByTime(75);
    expect(t.sockets).toHaveLength(2);
  });

  it('pushes realtime.resync when the cursor is too old', () => {
    const t = setup();
    t.realtime.start();
    t.last().open();
    t.last().receive({ kind: 'resync', cursor: 'c-90' });
    expect(t.events.at(-1)).toEqual({ type: 'realtime.resync' });
    expect(t.realtime.cursor).toBe('c-90');
  });

  it('on 4401 asks where the engine is: a new one reconnects there; the same one leaves it offline, unretried', async () => {
    const moved = setup({
      reacquire: (realtime) => {
        // What HttpBackend.retarget does with a new engine: the new URL, and a reconnect.
        realtime.retarget('wss://api.example.test/v1/realtime', ['https://api.example.test']);
        return Promise.resolve(true);
      },
    });
    moved.realtime.start();
    moved.last().drop(4401);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(moved.sockets).toHaveLength(2);

    let asked = 0;
    const same = setup({
      reacquire: () => {
        asked += 1;
        return Promise.resolve(false);
      },
    });
    same.realtime.start();
    same.last().drop(4401);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(asked).toBe(1);
    expect(same.sockets).toHaveLength(1);
    expect(same.realtime.status).toBe('offline');
  });

  it('connects with no token at all (the LAN page: the upgrade carries the credential), saying hello with null', () => {
    const page = setup({ token: () => null });
    page.realtime.start();
    expect(page.sockets).toHaveLength(1);
    page.last().open();
    expect(page.last().sent).toEqual([{ kind: 'hello', token: null, cursor: null }]);
    page.last().receive({ kind: 'ready', cursor: null });
    expect(page.realtime.status).toBe('open');
  });

  it('never opens a socket outside the allowlist', () => {
    const blocked = setup({ origins: [], url: 'wss://evil.example.test/v1/realtime' });
    blocked.realtime.start();
    expect(blocked.sockets).toHaveLength(0);
    expect(blocked.realtime.status).toBe('offline');
  });

  it('sends actions only while open, and stop closes for good', () => {
    const t = setup();
    t.realtime.start();
    t.realtime.send({ type: 'typing', conversationId: 'c', typing: true });
    t.last().open();
    t.last().receive({ kind: 'ready', cursor: null });
    t.realtime.send({ type: 'typing', conversationId: 'c', typing: true });
    expect(t.last().sent.filter((frame) => frame.kind === 'action')).toHaveLength(1);
    t.realtime.stop();
    expect(t.last().closed).toEqual({ code: 1000 });
    expect(t.realtime.status).toBe('offline');
    vi.advanceTimersByTime(60_000);
    expect(t.sockets).toHaveLength(1);
  });

  it("resumes from ready's cursor when the connection drops before any event", () => {
    const t = setup();
    t.realtime.start();
    t.last().open();
    t.last().receive({ kind: 'ready', cursor: 'c-40' });
    expect(t.realtime.cursor).toBe('c-40');
    t.last().drop();
    vi.advanceTimersByTime(75);
    t.last().open();
    expect(t.last().sent[0]).toEqual({ kind: 'hello', token: 'launch-1', cursor: 'c-40' });
  });
});
