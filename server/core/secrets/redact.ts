/**
 * Keeping secrets out of logs, transcripts and prompts. Two nets, because one is not enough:
 *  1. KNOWN secrets: the exact values the process holds (`SecretRegistry`) are replaced wherever they appear, in any
 *     encoding a vendor or a library is likely to echo (plain, URL-encoded, base64).
 *  2. SHAPES: the well-known key formats (Anthropic `sk-ant-…`, OpenAI `sk-…`, Fireworks `fw_…`, Google `AIza…`,
 *     GitHub tokens, `Bearer …`, `x-api-key: …`, JWTs) are replaced even when this process never held them.
 * `scrub` is applied at every exit that is not the vendor's own wire: log lines, error messages, tool results and
 * transcript text, and the strings that go into a model's context.
 */
import { REDACTED } from './secret.ts';

const SHAPES: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g,
  /sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g,
  /\bfw_[A-Za-z0-9]{16,}/g,
  /\bAIza[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /((?:x-api-key|api-key|authorization)["']?\s*[:=]\s*["']?)[^\s"',;]{8,}/gi,
];

/** Values shorter than this are not registered: replacing "abc" everywhere would mangle ordinary text. */
const MIN_KNOWN_LENGTH = 8;

export class SecretRegistry {
  /** Each registered form and what replaces it (the generic marker, or a named one such as `[secret:API_TOKEN]`). */
  readonly #forms = new Map<string, string>();
  /** The forms longest first (rebuilt after an `add`), so a scrub does not sort on every call. */
  #sorted: readonly string[] | null = null;

  /**
   * Registers a held secret (every common encoding of it). `marker` replaces it (default `[secret]`); a project
   * secret passes its name's marker (`secretMarker`), so output says WHICH variable was there and never its value.
   */
  add(value: string, marker: string = REDACTED): void {
    if (value.length < MIN_KNOWN_LENGTH) return;
    for (const form of encodedForms(value)) this.#forms.set(form, marker);
    this.#sorted = null;
  }

  /** Takes every form `other` holds, with its marker (a scrub that covers both). */
  absorb(other: SecretRegistry): void {
    for (const form of other.forms()) this.#forms.set(form, other.markerFor(form));
    this.#sorted = null;
  }

  /** Every form registered, longest first (a stream redactor matches them across chunk boundaries). */
  forms(): readonly string[] {
    this.#sorted ??= [...this.#forms.keys()].filter((form) => form !== '').sort((a, b) => b.length - a.length);
    return this.#sorted;
  }

  /** What replaces `form` (the generic marker for a form this registry does not hold). */
  markerFor(form: string): string {
    return this.#forms.get(form) ?? REDACTED;
  }

  scrub(text: string): string {
    let out = text;
    // Longest first, so a base64 form is not half-eaten by the plain one.
    for (const form of this.forms()) {
      if (out.includes(form)) out = out.split(form).join(this.markerFor(form));
    }
    return scrubShapes(out);
  }

  get size(): number {
    return this.#forms.size;
  }
}

/**
 * Every form of `value` a program is likely to print: plain, URL-encoded (both space styles), JSON-escaped, hex (both
 * cases), and base64 / base64url at each of the three byte offsets a value can sit at inside a longer encoded text
 * (`base64 <<< "Authorization: $TOKEN"` encodes the token differently from `base64 <<< "$TOKEN"`). An offset form is
 * the part of the encoding that depends on the value's bytes alone (the groups shared with what comes before or after
 * are cut off), so it is found wherever the value was encoded with other text around it.
 */
export function encodedForms(value: string): readonly string[] {
  const bytes = Buffer.from(value, 'utf8');
  const forms = new Set<string>([
    value,
    encodeURIComponent(value),
    encodeURIComponent(value).replace(/%20/g, '+'),
    JSON.stringify(value).slice(1, -1),
    bytes.toString('hex'),
    bytes.toString('hex').toUpperCase(),
  ]);
  for (const alphabet of ['base64', 'base64url'] as const) {
    forms.add(bytes.toString(alphabet));
    for (let offset = 0; offset < 3; offset += 1) {
      const padded = Buffer.concat([Buffer.alloc(offset), bytes]);
      const text = padded.toString(alphabet).replace(/=+$/, '');
      // Chars 0..3 hold bytes 0..2 (the pad's, with the value's first): cut when there is a pad. The last group holds
      // the value's last bytes with whatever follows: cut when it is not a whole group of three.
      const head = offset === 0 ? 0 : 4;
      const tail = padded.length % 3 === 0 ? 0 : (padded.length % 3) + 1;
      const core = text.slice(head, text.length - tail);
      if (core.length >= MIN_KNOWN_LENGTH) forms.add(core);
    }
  }
  forms.delete('');
  return [...forms];
}

/** The marker a named secret's value is replaced by: `[secret:NAME]` (the name only, never a hint of the value). */
export const secretMarker = (name: string): string => `[secret:${name}]`;

/**
 * The values this process holds that have no shape to recognise them by (a project's secrets, A3.14): registered
 * when the hub resolves or writes one, and applied by `scrubDeep` (so the server's log censoring) whenever no other
 * registry is given. Forms only grow while the process runs: a rotated value stays redacted.
 */
export const HELD_SECRETS = new SecretRegistry();

/** Replaces well-known key shapes; the header-style pattern keeps its name and drops only the value. */
export function scrubShapes(text: string): string {
  let out = text;
  for (const shape of SHAPES) {
    out = out.replace(shape, (_match, prefix: unknown) =>
      typeof prefix === 'string' ? `${prefix}${REDACTED}` : REDACTED,
    );
  }
  return out;
}

/** Scrubs every string in a JSON-like value (a log object, a tool result). Cycles are cut. */
export function scrubDeep(value: unknown, registry?: SecretRegistry, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return (registry ?? HELD_SECRETS).scrub(value);
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (value instanceof Error) {
    // An error keeps its name and its place in the log, with message, stack and cause censored.
    const censor = registry ?? HELD_SECRETS;
    const copy = new Error(censor.scrub(value.message));
    copy.name = value.name;
    if (value.stack !== undefined) copy.stack = censor.scrub(value.stack);
    if (value.cause !== undefined) copy.cause = scrubDeep(value.cause, registry, seen);
    for (const [key, item] of Object.entries(value))
      Object.defineProperty(copy, key, { value: scrubDeep(item, registry, seen), enumerable: true });
    return copy;
  }
  if (Array.isArray(value)) return value.map((item: unknown) => scrubDeep(item, registry, seen));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] =
      /(?:secret|api[-_]?key|token|password|authorization|credential)$/i.test(key) && typeof item === 'string'
        ? REDACTED
        : scrubDeep(item, registry, seen);
  }
  return out;
}

/** The pino `redact` paths the server's logger adds: any field with these names is censored before it is written. */
export const LOG_REDACT_PATHS: readonly string[] = [
  '*.apiKey',
  '*.api_key',
  '*.secret',
  '*.token',
  '*.password',
  '*.credential',
  // SSH machines (machines/ssh): a pasted private key, its passphrase, at any depth of a logged body.
  '*.privateKey',
  '*.passphrase',
  '*.credential.privateKey',
  '*.credential.passphrase',
  'req.headers.authorization',
  'req.headers["x-api-key"]',
  'headers.authorization',
  'headers["x-api-key"]',
];

/**
 * Redacts a STREAM (a terminal's output) whose chunks may split a secret anywhere. A chunk's tail that could be the
 * start of a registered form is held back until the next chunk shows whether it is (or `holdMs` passes with nothing
 * more); and every form found across the boundary with what was already sent has its part in the new chunk
 * replaced, so a value that straddles a timed flush still leaves only the few characters before the pause.
 */
export class StreamRedactor {
  readonly #registry: SecretRegistry;
  readonly #emit: (text: string) => void;
  readonly #holdMs: number;
  /** Raw text already sent (its last characters only: as many as a form can reach back). */
  #tail = '';
  /** Raw text not sent yet. */
  #pending = '';
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(registry: SecretRegistry, emit: (text: string) => void, holdMs = 250) {
    this.#registry = registry;
    this.#emit = emit;
    this.#holdMs = holdMs;
  }

  write(chunk: string): void {
    if (chunk === '') return;
    this.#pending += chunk;
    this.#process(false);
  }

  /** Sends whatever is held (the stream ended). */
  flush(): void {
    this.#process(true);
  }

  #process(final: boolean): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const forms = this.#registry.forms();
    const pending = this.#pending;
    if (pending === '') return;
    const longest = forms[0]?.length ?? 0;
    const base = this.#tail.length;
    const text = this.#tail + pending;
    // Ranges of `pending` that belong to a form (found in what was sent plus what is pending).
    const marks: [number, number, string][] = [];
    for (const form of forms) {
      for (let at = text.indexOf(form); at !== -1; at = text.indexOf(form, at + 1)) {
        const end = at + form.length;
        if (end > base) marks.push([Math.max(at, base) - base, end - base, this.#registry.markerFor(form)]);
      }
    }
    marks.sort((a, b) => a[0] - b[0]);
    let cut = pending.length;
    if (!final) {
      // The longest tail of `pending` that is a proper prefix of some form waits for the next chunk.
      for (let size = Math.min(pending.length, longest - 1); size > 0; size -= 1) {
        const tail = pending.slice(pending.length - size);
        if (forms.some((form) => form.length > size && form.startsWith(tail))) {
          cut = pending.length - size;
          break;
        }
      }
      // Never cut through a found form: it goes out whole (as the marker) now.
      for (const [start, end] of marks) if (start < cut && end > cut) cut = end;
    }
    let out = '';
    let at = 0;
    for (const [start, end, marker] of marks) {
      if (start >= cut) break;
      if (end <= at) continue;
      out += pending.slice(at, Math.max(at, start)) + marker;
      at = Math.min(end, cut);
    }
    out += pending.slice(at, cut);
    this.#tail = (this.#tail + pending.slice(0, cut)).slice(-Math.max(0, longest - 1));
    this.#pending = pending.slice(cut);
    if (out !== '') this.#emit(scrubShapes(out));
    if (this.#pending !== '') {
      this.#timer = setTimeout(() => {
        this.#process(true);
      }, this.#holdMs);
      this.#timer.unref();
    }
  }
}
