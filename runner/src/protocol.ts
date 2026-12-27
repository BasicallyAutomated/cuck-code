/**
 * The runner ⇄ hub link (DESIGN.md § Architecture: "dials back, HMAC"). The runner dials OUT to the hub over one
 * WebSocket (A0.4: no inbound port on the worker), and both ends prove they hold the runner's shared secret before
 * anything else crosses:
 *
 *   hub    → runner  { t: 'challenge', v, nonce: Nh }
 *   runner → hub     { t: 'hello', v, runnerId, nonce: Nr, mac: HMAC(secret, "cc-runner-hello" ‖ v ‖ runnerId ‖ Nh ‖ Nr) }
 *   hub    → runner  { t: 'welcome', v, mac: HMAC(secret, "cc-hub-welcome" ‖ v ‖ runnerId ‖ Nh ‖ Nr) }
 *
 * The hub refuses an unknown runner id or a wrong mac; the runner refuses a hub that cannot answer its nonce (a
 * look-alike endpoint that only relays). After the handshake every frame is sealed with a session key
 * K = HMAC(secret, "cc-session" ‖ runnerId ‖ Nh ‖ Nr), a per-direction sequence number and a MAC over both, so a frame
 * that was changed, replayed, reordered or sent the other way is refused and the link closes. The secret never
 * crosses the wire. TLS (wss) still protects confidentiality; this layer is integrity and mutual authentication, so
 * a plain-ws LAN link or a TLS-terminating proxy cannot inject a request.
 *
 * Pure: no sockets here. `runner/src/dialback.ts` (runner) and `server/features/sandboxes/link.ts` (hub) drive it.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const PROTOCOL_VERSION = 1;
/** A runner id: lower-case letters, digits and dashes, 3–40 long (it ends up in container labels and names). */
export const RUNNER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const NONCE_BYTES = 32;
/** A sealed frame's body is at most this long (bulk data never rides this link: A0.4's head-of-line finding). */
export const MAX_BODY_CHARS = 1 << 20;

export class LinkError extends Error {
  override readonly name = 'LinkError';
}

export interface Challenge {
  readonly t: 'challenge';
  readonly v: number;
  readonly nonce: string;
}
export interface Hello {
  readonly t: 'hello';
  readonly v: number;
  readonly runnerId: string;
  readonly nonce: string;
  readonly mac: string;
}
export interface Welcome {
  readonly t: 'welcome';
  readonly v: number;
  readonly mac: string;
}
export interface SealedFrame {
  readonly t: 'msg';
  readonly seq: number;
  readonly body: string;
  readonly mac: string;
}

type Direction = 'h2r' | 'r2h';

const mac = (key: Buffer | string, ...parts: readonly (string | number)[]): string =>
  createHmac('sha256', key).update(parts.map(String).join('\0')).digest('hex');

/** Constant-time comparison of two hex MACs (false for any malformed input, never a throw). */
function macEquals(expected: string, given: unknown): boolean {
  if (typeof given !== 'string' || !/^[0-9a-f]{64}$/.test(given)) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(given, 'hex'));
}

const isNonce = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

/** Parses one text frame into an object with exactly `keys` (anything else is a protocol error). */
function parseExact(text: string, keys: readonly string[]): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new LinkError('frame is not JSON');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new LinkError('frame is not an object');
  const record = value as Record<string, unknown>;
  const got = Object.keys(record).sort();
  const want = [...keys].sort();
  if (got.length !== want.length || got.some((key, index) => key !== want[index])) {
    throw new LinkError(`frame fields must be exactly ${want.join(', ')}`);
  }
  return record;
}

export function newChallenge(): Challenge {
  return { t: 'challenge', v: PROTOCOL_VERSION, nonce: randomBytes(NONCE_BYTES).toString('base64url') };
}

export function parseChallenge(text: string): Challenge {
  const frame = parseExact(text, ['t', 'v', 'nonce']);
  if (frame['t'] !== 'challenge' || frame['v'] !== PROTOCOL_VERSION || !isNonce(frame['nonce'])) {
    throw new LinkError('bad challenge');
  }
  return { t: 'challenge', v: PROTOCOL_VERSION, nonce: frame['nonce'] };
}

/** The runner's answer to a challenge, and the nonce it keeps to check the hub's welcome. */
export function answerChallenge(secret: string, runnerId: string, challenge: Challenge): Hello {
  if (!RUNNER_ID_PATTERN.test(runnerId)) throw new LinkError('bad runner id');
  const nonce = randomBytes(NONCE_BYTES).toString('base64url');
  return {
    t: 'hello',
    v: PROTOCOL_VERSION,
    runnerId,
    nonce,
    mac: mac(secret, 'cc-runner-hello', PROTOCOL_VERSION, runnerId, challenge.nonce, nonce),
  };
}

/**
 * The hub's check of a hello. `secretFor` answers the runner's secret, or undefined for an id it does not know (the
 * refusal is the same either way, so an id cannot be probed). Returns the welcome to send and the hub's channel.
 */
export function acceptHello(
  text: string,
  challenge: Challenge,
  secretFor: (runnerId: string) => string | undefined,
): { readonly runnerId: string; readonly welcome: Welcome; readonly channel: SecureChannel } {
  const frame = parseExact(text, ['t', 'v', 'runnerId', 'nonce', 'mac']);
  const runnerId = frame['runnerId'];
  const nonce = frame['nonce'];
  if (
    frame['t'] !== 'hello' ||
    frame['v'] !== PROTOCOL_VERSION ||
    typeof runnerId !== 'string' ||
    !RUNNER_ID_PATTERN.test(runnerId) ||
    !isNonce(nonce)
  ) {
    throw new LinkError('bad hello');
  }
  const secret = secretFor(runnerId);
  // Compute a MAC even for an unknown id, so both refusals take the same time.
  const expected = mac(
    secret ?? 'unknown-runner',
    'cc-runner-hello',
    PROTOCOL_VERSION,
    runnerId,
    challenge.nonce,
    nonce,
  );
  if (!macEquals(expected, frame['mac']) || secret === undefined) throw new LinkError('runner not authenticated');
  const welcome: Welcome = {
    t: 'welcome',
    v: PROTOCOL_VERSION,
    mac: mac(secret, 'cc-hub-welcome', PROTOCOL_VERSION, runnerId, challenge.nonce, nonce),
  };
  return { runnerId, welcome, channel: new SecureChannel(sessionKey(secret, runnerId, challenge.nonce, nonce), 'h2r') };
}

/** The runner's check of the hub's welcome: the hub proved it holds the secret too. */
export function acceptWelcome(text: string, secret: string, challenge: Challenge, hello: Hello): SecureChannel {
  const frame = parseExact(text, ['t', 'v', 'mac']);
  const expected = mac(secret, 'cc-hub-welcome', PROTOCOL_VERSION, hello.runnerId, challenge.nonce, hello.nonce);
  if (frame['t'] !== 'welcome' || frame['v'] !== PROTOCOL_VERSION || !macEquals(expected, frame['mac'])) {
    throw new LinkError('hub not authenticated');
  }
  return new SecureChannel(sessionKey(secret, hello.runnerId, challenge.nonce, hello.nonce), 'r2h');
}

function sessionKey(secret: string, runnerId: string, hubNonce: string, runnerNonce: string): Buffer {
  return Buffer.from(mac(secret, 'cc-session', PROTOCOL_VERSION, runnerId, hubNonce, runnerNonce), 'hex');
}

/**
 * One end of an authenticated link: `seal` numbers and MACs what this end sends, `open` checks what the other end
 * sent (its MAC, its direction, and that its sequence number is exactly the next one). Any failure throws: the
 * caller closes the link, it never skips a frame.
 */
export class SecureChannel {
  readonly #key: Buffer;
  readonly #sendDirection: Direction;
  readonly #receiveDirection: Direction;
  #sent = 0;
  #received = 0;

  constructor(key: Buffer, sendDirection: Direction) {
    this.#key = key;
    this.#sendDirection = sendDirection;
    this.#receiveDirection = sendDirection === 'h2r' ? 'r2h' : 'h2r';
  }

  seal(body: unknown): string {
    const text = JSON.stringify(body);
    if (text.length > MAX_BODY_CHARS) throw new LinkError('frame too large');
    this.#sent += 1;
    const frame: SealedFrame = {
      t: 'msg',
      seq: this.#sent,
      body: text,
      mac: mac(this.#key, this.#sendDirection, this.#sent, text),
    };
    return JSON.stringify(frame);
  }

  open(text: string): unknown {
    if (text.length > MAX_BODY_CHARS * 2) throw new LinkError('frame too large');
    const frame = parseExact(text, ['t', 'seq', 'body', 'mac']);
    const seq = frame['seq'];
    const body = frame['body'];
    if (frame['t'] !== 'msg' || typeof seq !== 'number' || typeof body !== 'string') throw new LinkError('bad frame');
    if (seq !== this.#received + 1) throw new LinkError('frame out of sequence (replayed, dropped or reordered)');
    if (!macEquals(mac(this.#key, this.#receiveDirection, seq, body), frame['mac'])) {
      throw new LinkError('frame MAC does not match');
    }
    this.#received = seq;
    return JSON.parse(body) as unknown;
  }
}
