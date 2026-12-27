/**
 * Reading providers' streaming answers: server-sent events (OpenAI, Anthropic, Gemini) and newline-delimited JSON
 * (Ollama), from a fetch body, whatever the chunk boundaries.
 */

export interface SseMessage {
  readonly event: string;
  readonly data: string;
  /** A comment line (`: …`), its text after the colon; only when asked (`readSse(body, { comments: true })`). */
  readonly comment?: true;
}

async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index: number;
      while ((index = buffer.search(/\r\n|\r|\n/)) >= 0) {
        // A CR at the end may be half of a CRLF split across chunks: wait for the next one.
        if (buffer[index] === '\r' && index === buffer.length - 1) break;
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + (buffer.startsWith('\r\n', index) ? 2 : 1));
        yield line;
      }
    }
    buffer += decoder.decode();
    if (buffer !== '') yield buffer;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Server-sent events (WHATWG rules: `event:`, multi-line `data:`, comments, a blank line dispatches). Comments are
 * skipped unless `comments` is set: then each is its own message (the GPU fleet says a cold start in them).
 */
export async function* readSse(
  body: ReadableStream<Uint8Array>,
  options: { readonly comments?: boolean } = {},
): AsyncGenerator<SseMessage> {
  let event = '';
  let data: string[] = [];
  let first = true;
  for await (let line of lines(body)) {
    if (first) {
      if (line.startsWith('\uFEFF')) line = line.slice(1);
      first = false;
    }
    if (line === '') {
      if (data.length > 0) yield { event: event || 'message', data: data.join('\n') };
      event = '';
      data = [];
      continue;
    }
    if (line.startsWith(':')) {
      if (options.comments === true) yield { event: '', data: line.slice(1).trimStart(), comment: true };
      continue;
    }
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  if (data.length > 0) yield { event: event || 'message', data: data.join('\n') };
}

/** Newline-delimited JSON objects (blank lines skipped). */
export async function* readNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator {
  for await (const line of lines(body)) {
    if (line.trim() === '') continue;
    yield JSON.parse(line) as unknown;
  }
}

/** A JSON payload of a provider's stream, or undefined when it is not JSON (a `[DONE]` sentinel). */
export function jsonOf(data: string): unknown {
  try {
    return JSON.parse(data) as unknown;
  } catch {
    return undefined;
  }
}
