/**
 * Conformance suite for `RealtimeTransport` text channels (A1.11, A1.12): what every implementation must do for a
 * terminal's output, whatever carries it. An implementation passes by passing this file: the kit's transport over an
 * in-memory link (packages/ui/src/transport/realtime.test.ts) and the app's link over the REAL server's realtime
 * WebSocket (server/features/code/terminal-resume.test.ts), later the plugin's SSE-and-POST one.
 *
 * Channels carry `TextChunk` events and end with a `TextEnd`. Test-only (imports vitest); not exported from the
 * package index.
 */
import { describe, expect, it } from 'vitest';
import type { RealtimeAction, RealtimeOffset, RealtimeTransport, TextChunk, TextEnd } from '../transport.ts';

export interface RealtimeUnderTest {
  readonly transport: RealtimeTransport;
  /** Opens a text source on the server (a terminal) and answers its channel name. */
  open(): Promise<string>;
  /** The source writes `text` (live: it reaches the client only through the server). */
  write(channel: string, text: string): Promise<void>;
  /** The source ends. */
  end(channel: string, exitCode: number | null): Promise<void>;
  /** Cuts the connection (as a network would); the implementation reconnects by itself. */
  drop(): void;
  /** Resolves once the client has noticed the connection is down (not `open`). */
  down(): Promise<void>;
  /** Resolves once the connection is `open` again. */
  reconnected(): Promise<void>;
  /** The characters a source keeps for replay (the suite writes more to see a reset). */
  readonly keptChars: number;
  /** A channel name of the same kind that the server never had. */
  unknownChannel(): string;
  /**
   * Makes the server send `channel`'s output after `offset` again on this connection, behind the transport's back
   * (as a late live copy or another attach would): every one of those events is a repeat.
   */
  replayFrom(channel: string, offset: RealtimeOffset): Promise<void>;
  /** The text the server received as input on `channel` (actions of type `input`, payload `{ data }`). */
  inputs(channel: string): Promise<string>;
  cleanup(): Promise<void>;
}

const WAIT_MS = 10_000;

async function until(what: string, check: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

interface Received {
  text: string;
  readonly offsets: RealtimeOffset[];
  readonly resets: RealtimeOffset[];
  ended: TextEnd | null;
  gone: boolean;
}

function follow(
  transport: RealtimeTransport,
  channel: string,
  from: RealtimeOffset | null,
): { readonly received: Received; readonly stop: () => void } {
  const received: Received = { text: '', offsets: [], resets: [], ended: null, gone: false };
  const stop = transport.subscribe<TextChunk, TextEnd>(channel, from, {
    event: (event) => {
      received.text += event.payload.data;
      received.offsets.push(event.offset);
    },
    reset: (offset) => {
      received.resets.push(offset);
    },
    end: (detail) => {
      received.ended = detail;
    },
    gone: () => {
      received.gone = true;
    },
  });
  return { received, stop };
}

const line = (n: number): string => `n${String(n)}\r\n`;

export function realtimeTransportConformance(label: string, open: () => Promise<RealtimeUnderTest>): void {
  async function using(run: (rig: RealtimeUnderTest) => Promise<void>): Promise<void> {
    const rig = await open();
    try {
      await run(rig);
    } finally {
      await rig.cleanup();
    }
  }

  describe(`${label}: RealtimeTransport conformance`, () => {
    it('delivers live output once, in order, with offsets that end where each event ends', () =>
      using(async (rig) => {
        const channel = await rig.open();
        const { received, stop } = follow(rig.transport, channel, 0);
        for (const piece of ['ab', 'cde', 'f']) await rig.write(channel, piece);
        await until('abcdef', () => received.text.length >= 6);
        expect(received.text).toBe('abcdef');
        expect(received.offsets).toEqual([2, 5, 6]);
        stop();
      }));

    it('shows every character exactly once across repeated drops (replay from the offset)', () =>
      using(async (rig) => {
        const channel = await rig.open();
        const { received, stop } = follow(rig.transport, channel, 0);
        let written = '';
        let drops = 0;
        for (let n = 1; n <= 120; n += 1) {
          written += line(n);
          await rig.write(channel, line(n));
          if (n % 15 === 0) {
            rig.drop();
            await rig.down();
            drops += 1;
            // Output written while the connection is down reaches the client only by replay.
            for (let k = 0; k < 3; k += 1) {
              n += 1;
              written += line(n);
              await rig.write(channel, line(n));
            }
            await rig.reconnected();
          }
        }
        await until('every line', () => received.text.length >= written.length);
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(drops).toBeGreaterThan(5);
        expect(received.text).toBe(written);
        expect(received.offsets.at(-1)).toBe(written.length);
        stop();
      }));

    it('drops repeats: output the server sends again is not applied twice', () =>
      using(async (rig) => {
        const channel = await rig.open();
        const { received, stop } = follow(rig.transport, channel, 0);
        await rig.write(channel, 'abc');
        await rig.write(channel, 'def');
        await until('abcdef', () => received.text === 'abcdef');
        await rig.replayFrom(channel, 0);
        await rig.replayFrom(channel, 1);
        await new Promise((resolve) => setTimeout(resolve, 150));
        await rig.write(channel, 'g');
        await until('g', () => received.text.endsWith('g'));
        expect(received.text).toBe('abcdefg');
        stop();
      }));

    it('delivers what was written while the connection was down, with nothing written after it', () =>
      using(async (rig) => {
        const channel = await rig.open();
        const { received, stop } = follow(rig.transport, channel, 0);
        await rig.write(channel, 'before ');
        await until('before', () => received.text === 'before ');
        rig.drop();
        await rig.down();
        await rig.write(channel, 'while down');
        await rig.reconnected();
        await until('what was written while down', () => received.text.length >= 'before while down'.length);
        expect(received.text).toBe('before while down');
        stop();
      }));

    it('resumes a new subscription from an offset kept earlier (a reload), and from now with null', () =>
      using(async (rig) => {
        const channel = await rig.open();
        const first = follow(rig.transport, channel, 0);
        await rig.write(channel, 'hello ');
        await until('hello', () => first.received.text === 'hello ');
        const kept = first.received.offsets.at(-1) ?? 0;
        first.stop();
        await rig.write(channel, 'world');
        const second = follow(rig.transport, channel, kept);
        await until('world', () => second.received.text === 'world');
        second.stop();
        const live = follow(rig.transport, channel, null);
        await new Promise((resolve) => setTimeout(resolve, 100));
        await rig.write(channel, '!');
        await until('!', () => live.received.text === '!');
        live.stop();
      }));

    it('answers a reset when what was asked for is no longer kept, then continues from there', () =>
      using(async (rig) => {
        const channel = await rig.open();
        const chunk = 'x'.repeat(Math.max(1, Math.ceil(rig.keptChars / 4)));
        let written = '';
        for (let index = 0; index < 8; index += 1) {
          written += chunk;
          await rig.write(channel, chunk);
        }
        const { received, stop } = follow(rig.transport, channel, 0);
        await until('the reset and the kept tail', () => received.resets.length > 0 && received.text.length > 0);
        await new Promise((resolve) => setTimeout(resolve, 100));
        const reset = received.resets[0] ?? -1;
        expect(reset).toBeGreaterThan(0);
        expect(received.text).toBe(written.slice(reset));
        stop();
      }));

    it('ends after the last output, also for a subscription that attaches after the end', () =>
      using(async (rig) => {
        const channel = await rig.open();
        const live = follow(rig.transport, channel, 0);
        await rig.write(channel, 'bye');
        await rig.end(channel, 3);
        await until('the end', () => live.received.ended !== null);
        expect(live.received.text).toBe('bye');
        expect(live.received.ended).toEqual({ exitCode: 3 });
        const late = follow(rig.transport, channel, 0);
        await until('the late end', () => late.received.ended !== null);
        expect(late.received.text).toBe('bye');
        late.stop();
      }));

    it('says a channel the server does not have is gone', () =>
      using(async (rig) => {
        const { received, stop } = follow(rig.transport, rig.unknownChannel(), 0);
        await until('gone', () => received.gone);
        expect(received.text).toBe('');
        stop();
      }));

    it('stops delivering once unsubscribed', () =>
      using(async (rig) => {
        const channel = await rig.open();
        const { received, stop } = follow(rig.transport, channel, 0);
        await rig.write(channel, 'a');
        await until('a', () => received.text === 'a');
        stop();
        await rig.write(channel, 'b');
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(received.text).toBe('a');
      }));

    it('sends an action made while disconnected once the connection is back, once', () =>
      using(async (rig) => {
        const channel = await rig.open();
        const { stop } = follow(rig.transport, channel, 0);
        rig.drop();
        await rig.down();
        const action: RealtimeAction<{ data: string }> = {
          channel,
          type: 'input',
          payload: { data: 'ls\r' },
          id: `input-${channel}`,
        };
        const sent = [rig.transport.send(action), rig.transport.send(action)];
        await rig.reconnected();
        await Promise.all(sent);
        let inputs = '';
        await until('the input', () => {
          void rig.inputs(channel).then((text) => {
            inputs = text;
          });
          return inputs !== '';
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(await rig.inputs(channel)).toBe('ls\r');
        stop();
      }));
  });
}
