/**
 * Server-sent events parser, per WHATWG HTML "Interpreting an event stream" (§9.2.6):
 *  - lines end in CRLF, LF or CR — including a CR at the end of one chunk and its LF at the start of the
 *    next (counted once);
 *  - a leading U+FEFF BOM is skipped once;
 *  - `:` starts a comment; `field: value` strips exactly one leading space from the value; a line
 *    without a colon is a field with an empty value; unknown fields are ignored;
 *  - `data` lines accumulate joined by LF; `event` sets the type (default `message`); `id` sets the last
 *    event ID unless it contains U+0000 (and persists across events); `retry` takes ASCII digits only;
 *  - a blank line dispatches — nothing when no data accumulated (the type buffer still resets);
 *  - at end of stream an incomplete event (no trailing blank line) is discarded.
 * Chunk boundaries never change the result (fuzzed in tests/unit/api/sse.test.ts).
 *
 * Environment-neutral; used by HttpBackend inside api.worker.
 */

export interface SseEvent {
  readonly type: string;
  readonly data: string;
  /** Last event ID at dispatch (empty until an `id` field sets one). */
  readonly lastEventId: string;
}

export interface SseParser {
  /** Feeds decoded text, chunked any way at all. */
  push(text: string): void;
  /** End of stream: discards a trailing incomplete event. */
  end(): void;
  /** Most recent valid `retry` value (ms). */
  readonly retry: number | undefined;
  readonly lastEventId: string;
}

const SSE = {
  defaultType: 'message',
  field: { data: 'data', event: 'event', id: 'id', retry: 'retry' },
} as const;

const LF = 0x0a;
const CR = 0x0d;
const COLON = 0x3a;
const SPACE = 0x20;
const BOM = 0xfeff;
const DIGITS = /^[0-9]+$/;

export function createSseParser(onEvent: (event: SseEvent) => void): SseParser {
  let pending = '';
  let started = false;
  /** The previous chunk ended in CR: an LF opening the next chunk belongs to that line break. */
  let skipLf = false;
  let data = '';
  let type = '';
  let lastEventId = '';
  let retry: number | undefined;

  function dispatch(): void {
    if (data.length === 0) {
      type = '';
      return;
    }
    const payload = data.charCodeAt(data.length - 1) === LF ? data.slice(0, -1) : data;
    const event: SseEvent = { type: type.length > 0 ? type : SSE.defaultType, data: payload, lastEventId };
    data = '';
    type = '';
    onEvent(event);
  }

  function processLine(line: string): void {
    if (line.length === 0) {
      dispatch();
      return;
    }
    if (line.charCodeAt(0) === COLON) return;
    const colon = line.indexOf(String.fromCharCode(COLON));
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.charCodeAt(0) === SPACE) value = value.slice(1);
    switch (field) {
      case SSE.field.data:
        data += `${value}\n`;
        return;
      case SSE.field.event:
        type = value;
        return;
      case SSE.field.id:
        if (!value.includes(String.fromCharCode(0))) lastEventId = value;
        return;
      case SSE.field.retry:
        if (DIGITS.test(value)) retry = Number(value);
        return;
      default:
      // Unknown fields are ignored.
    }
  }

  return {
    push(text) {
      if (text.length === 0) return;
      let index = 0;
      if (!started) {
        started = true;
        if (text.charCodeAt(0) === BOM) index = 1;
      }
      if (skipLf) {
        skipLf = false;
        if (text.charCodeAt(index) === LF) index++;
      }
      let lineStart = index;
      for (; index < text.length; index++) {
        const code = text.charCodeAt(index);
        if (code !== LF && code !== CR) continue;
        const line = pending + text.slice(lineStart, index);
        pending = '';
        if (code === CR) {
          if (index + 1 === text.length) skipLf = true;
          else if (text.charCodeAt(index + 1) === LF) index++;
        }
        lineStart = index + 1;
        processLine(line);
      }
      pending += text.slice(lineStart);
    },
    end() {
      pending = '';
      data = '';
      type = '';
      skipLf = false;
    },
    get retry() {
      return retry;
    },
    get lastEventId() {
      return lastEventId;
    },
  };
}

/**
 * Reads a `text/event-stream` body, decoding UTF-8 across chunk boundaries, until it ends or `until()`
 * turns true after a chunk (e.g. a terminal event arrived: the reader is then cancelled, closing the
 * connection). Aborting the fetch that produced `body` rejects the pending read, and so this promise.
 */
export async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: SseEvent) => void,
  until: () => boolean = () => false,
): Promise<SseParser> {
  // ignoreBOM keeps a BOM in the text so the parser strips exactly one, as the spec's UTF-8 decode does.
  const decoder = new TextDecoder(undefined, { ignoreBOM: true });
  const parser = createSseParser(onEvent);
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
      if (until()) {
        await reader.cancel();
        return parser;
      }
    }
    parser.push(decoder.decode());
    parser.end();
    return parser;
  } finally {
    reader.releaseLock();
  }
}
