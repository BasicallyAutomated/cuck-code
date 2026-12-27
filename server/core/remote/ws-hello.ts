/**
 * The realtime socket's first frame, as the desktop app's server relay checks it (./relay.ts). The app's API worker
 * sends its launch token in that frame (`{ kind: 'hello', token, cursor }`, src/api/worker/realtime-socket.ts), not on
 * the upgrade (a browser WebSocket carries no Authorization header). So the relay reads that one frame before it
 * forwards a byte of the person's to the server: the token must be its own, and it is replaced by `null` (the server
 * authenticates the upgrade by the session cookie, through its gateway, and never needs the relay's token).
 *
 * RFC 6455 framing, the part a client's first frame uses: one FIN text frame, masked, small. Anything else (a
 * fragment, a binary or control frame, an unmasked or oversized one) is refused. Pure: no I/O.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';

const OPCODE_TEXT = 0x1;
const OPCODE_CLOSE = 0x8;
const MAX_HELLO = 65_536;

/** A complete first frame and the bytes after it; `incomplete` (read more), or `invalid` (refuse). */
export type FirstFrame = { readonly payload: Buffer; readonly rest: Buffer } | 'incomplete' | 'invalid';

/** Parses the client's first frame from what has arrived so far. */
export function readClientTextFrame(buffer: Buffer): FirstFrame {
  if (buffer.length < 2) return 'incomplete';
  const first = buffer[0] ?? 0;
  const second = buffer[1] ?? 0;
  const fin = (first & 0x80) !== 0;
  const reserved = first & 0x70;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  if (!fin || reserved !== 0 || opcode !== OPCODE_TEXT || !masked) return 'invalid';
  let length = second & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return 'incomplete';
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return 'incomplete';
    const big = buffer.readBigUInt64BE(2);
    if (big > BigInt(MAX_HELLO)) return 'invalid';
    length = Number(big);
    offset = 10;
  }
  if (length > MAX_HELLO) return 'invalid';
  if (buffer.length < offset + 4 + length) return 'incomplete';
  const mask = buffer.subarray(offset, offset + 4);
  const payload = Buffer.alloc(length);
  for (let index = 0; index < length; index += 1) {
    payload[index] = (buffer[offset + 4 + index] ?? 0) ^ (mask[index % 4] ?? 0);
  }
  return { payload, rest: buffer.subarray(offset + 4 + length) };
}

/** A client-to-server text frame (masked, as RFC 6455 requires of a client). */
export function maskedTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const length = payload.length;
  const header =
    length < 126
      ? Buffer.from([0x80 | OPCODE_TEXT, 0x80 | length])
      : length < 65_536
        ? Buffer.from([0x80 | OPCODE_TEXT, 0x80 | 126, length >> 8, length & 0xff])
        : (() => {
            const big = Buffer.alloc(10);
            big[0] = 0x80 | OPCODE_TEXT;
            big[1] = 0x80 | 127;
            big.writeBigUInt64BE(BigInt(length), 2);
            return big;
          })();
  const mask = randomBytes(4);
  const body = Buffer.alloc(length);
  for (let index = 0; index < length; index += 1) body[index] = (payload[index] ?? 0) ^ (mask[index % 4] ?? 0);
  return Buffer.concat([header, mask, body]);
}

/** A server-to-client close frame with `code` (unmasked). 4401 tells the app's worker its token was refused. */
export function closeFrame(code: number): Buffer {
  return Buffer.from([0x80 | OPCODE_CLOSE, 2, (code >> 8) & 0xff, code & 0xff]);
}

/**
 * Whether the frame is a `hello` carrying `token`; if so, the same hello with the token replaced by `null`, which is
 * what is sent on. Compared in constant time.
 */
export function checkHello(
  payload: Buffer,
  token: string,
): { readonly ok: true; readonly forward: string } | { readonly ok: false } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload.toString('utf8'));
  } catch {
    return { ok: false };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ok: false };
  const record = parsed as Record<string, unknown>;
  const presented = record['token'];
  if (record['kind'] !== 'hello' || typeof presented !== 'string') return { ok: false };
  const a = Buffer.from(presented);
  const b = Buffer.from(token);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false };
  return { ok: true, forward: JSON.stringify({ ...record, token: null }) };
}
