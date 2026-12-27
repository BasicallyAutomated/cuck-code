/**
 * SSE parser (src/api/worker/sse.ts) against the WHATWG "Interpreting an event stream" rules, plus
 * fast-check fuzzing: any split of the stream into chunks — at text or byte level, including inside a
 * CRLF pair or a multi-byte UTF-8 sequence — yields exactly the events of the unsplit stream.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSseParser, readSseStream, type SseEvent } from '../../../src/api/worker/sse.ts';

function parse(chunks: readonly string[]): { events: SseEvent[]; retry: number | undefined; lastEventId: string } {
  const events: SseEvent[] = [];
  const parser = createSseParser((event) => events.push(event));
  for (const chunk of chunks) parser.push(chunk);
  parser.end();
  return { events, retry: parser.retry, lastEventId: parser.lastEventId };
}

const ev = (data: string, type = 'message', lastEventId = ''): SseEvent => ({ type, data, lastEventId });

describe('spec examples and rules', () => {
  it('multi-line data joins with LF', () => {
    expect(parse(['data: YHOO\ndata: +2\ndata: 10\n\n']).events).toEqual([ev('YHOO\n+2\n10')]);
  });

  it('comments, ids that persist and reset, and an unterminated final event (discarded)', () => {
    const stream = ': test stream\n\ndata: first event\nid: 1\n\ndata:second event\nid\n\ndata:  third event\n';
    expect(parse([stream]).events).toEqual([ev('first event', 'message', '1'), ev('second event', 'message', '')]);
  });

  it('field without a colon, empty data, and the empty-data-buffer rule', () => {
    expect(parse(['data\n\ndata\ndata\n\ndata:']).events).toEqual([ev(''), ev('\n')]);
    // A blank line with no data dispatches nothing but resets the event type.
    expect(parse(['event: lost\n\ndata: x\n\n']).events).toEqual([ev('x')]);
  });

  it('strips exactly one leading space from a value', () => {
    expect(parse(['data:test\n\ndata: test\n\ndata:  test\n\n']).events).toEqual([ev('test'), ev('test'), ev(' test')]);
  });

  it('event types, unknown fields, and NULL in id', () => {
    const stream = 'event: add\nfoo: bar\ndata: 73857293\n\nid: a\u0000b\ndata: y\n\nid: ok\ndata: z\n\n';
    expect(parse([stream]).events).toEqual([ev('73857293', 'add'), ev('y'), ev('z', 'message', 'ok')]);
  });

  it('accepts LF, CR and CRLF line endings — even a CRLF split across chunks', () => {
    expect(parse(['data: a\r\n\r\ndata: b\r\rdata: c\n\n']).events).toEqual([ev('a'), ev('b'), ev('c')]);
    expect(parse(['data: a\r', '\n', '\r', '\ndata: b\r', '\r']).events).toEqual([ev('a'), ev('b')]);
  });

  it('retry takes ASCII digits only', () => {
    expect(parse(['retry: 3000\n\n']).retry).toBe(3000);
    expect(parse(['retry: 3000\nretry: 3s\nretry: -1\n\n']).retry).toBe(3000);
    expect(parse(['retry: 1٢3\n\n']).retry).toBeUndefined();
  });

  it('skips one leading BOM only', () => {
    expect(parse(['\uFEFFdata: x\n\n']).events).toEqual([ev('x')]);
    expect(parse(['\uFEFF\uFEFFdata: x\n\n']).events).toEqual([]);
    expect(parse(['data: \uFEFFx\n\n']).events).toEqual([ev('\uFEFFx')]);
  });
});

// ── fuzzing ────────────────────────────────────────────────────────────────────────────────────────

interface GeneratedEvent {
  readonly type: string | undefined;
  readonly data: readonly string[];
  readonly id: string | undefined;
  readonly comment: string | undefined;
}

const noBreaks = fc.string({ unit: 'grapheme', maxLength: 12 }).filter((text) => !/[\r\n]/.test(text));
const generatedEvent: fc.Arbitrary<GeneratedEvent> = fc.record({
  type: fc.option(fc.stringMatching(/^[a-z][a-z.]{0,8}$/), { nil: undefined }),
  data: fc.array(noBreaks, { minLength: 1, maxLength: 4 }),
  id: fc.option(
    noBreaks.filter((text) => !text.includes('\u0000')),
    { nil: undefined },
  ),
  comment: fc.option(noBreaks, { nil: undefined }),
});

function serialize(events: readonly GeneratedEvent[], eol: string, bom: boolean): string {
  const lines: string[] = [];
  for (const event of events) {
    if (event.comment !== undefined) lines.push(`:${event.comment}`);
    if (event.type !== undefined) lines.push(`event: ${event.type}`);
    for (const line of event.data) lines.push(`data: ${line}`);
    if (event.id !== undefined) lines.push(`id: ${event.id}`);
    lines.push('');
  }
  return (bom ? '\uFEFF' : '') + lines.map((line) => line + eol).join('');
}

function expected(events: readonly GeneratedEvent[]): SseEvent[] {
  let lastEventId = '';
  return events.map((event) => {
    if (event.id !== undefined) lastEventId = event.id;
    return { type: event.type ?? 'message', data: event.data.join('\n'), lastEventId };
  });
}

function splitAt<T extends { slice(start: number, end?: number): T; readonly length: number }>(
  value: T,
  cuts: readonly number[],
): T[] {
  const points = [...new Set(cuts.map((cut) => cut % (value.length + 1)))].sort((a, b) => a - b);
  const parts: T[] = [];
  let start = 0;
  for (const point of points) {
    parts.push(value.slice(start, point));
    start = point;
  }
  parts.push(value.slice(start));
  return parts;
}

describe('chunk-boundary fuzzing', () => {
  const streams = fc.record({
    events: fc.array(generatedEvent, { maxLength: 6 }),
    eol: fc.constantFrom('\n', '\r', '\r\n'),
    bom: fc.boolean(),
    cuts: fc.array(fc.nat(), { maxLength: 30 }),
  });

  it('text chunks: any split yields the same events as the whole stream', () => {
    fc.assert(
      fc.property(streams, ({ events, eol, bom, cuts }) => {
        const text = serialize(events, eol, bom);
        const whole = parse([text]).events;
        expect(whole).toEqual(expected(events));
        expect(parse(splitAt(text, cuts)).events).toEqual(whole);
        // One character at a time is the most adversarial split of all.
        expect(parse(Array.from(text)).events).toEqual(whole);
      }),
      { numRuns: 300 },
    );
  });

  it('byte chunks through readSseStream: UTF-8 sequences split anywhere still decode', async () => {
    await fc.assert(
      fc.asyncProperty(streams, async ({ events, eol, bom, cuts }) => {
        const bytes = new TextEncoder().encode(serialize(events, eol, bom));
        const chunks = splitAt(bytes, cuts);
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.close();
          },
        });
        const received: SseEvent[] = [];
        await readSseStream(body, (event) => received.push(event));
        expect(received).toEqual(expected(events));
      }),
      { numRuns: 200 },
    );
  });

  it('readSseStream stops reading once `until` holds (terminal event) and cancels the body', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: one\n\n'));
        controller.enqueue(new TextEncoder().encode('data: two\n\n'));
      },
      cancel() {
        cancelled = true;
      },
    });
    const received: string[] = [];
    await readSseStream(
      body,
      (event) => received.push(event.data),
      () => received.length > 0,
    );
    expect(received).toEqual(['one']);
    expect(cancelled).toBe(true);
  });
});
