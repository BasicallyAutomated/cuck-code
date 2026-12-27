/**
 * PII scrubbing for error reports (capability `lifecycle.errorReporting`): whatever an error message or stack holds,
 * what leaves this module carries no email address, token, key, id, long number, URL query or fragment, or user
 * folder name. Each rule replaces a match with a fixed marker; the order matters (URLs before ids, tokens before
 * numbers). Add a rule here for any data your app might put into an error message.
 */

interface ScrubRule {
  readonly pattern: RegExp;
  readonly replace: string;
}

/** Longest message and stack kept (characters), and the most stack lines. */
export const SCRUB_LIMITS = { message: 500, stack: 4_000, stackLines: 40 } as const;

export const SCRUB_RULES: readonly ScrubRule[] = [
  // URLs: keep scheme, host and path; drop the query and the fragment (they carry tokens, search terms, ids).
  { pattern: /\b((?:https?|wss?|file|tauri|ipc):\/\/[^\s?#'"<>)]*)[?#][^\s'"<>)]*/gi, replace: '$1?[query]' },
  // Email addresses.
  { pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, replace: '[email]' },
  // Authorization values and JWTs.
  { pattern: /\b(Bearer|Basic|Token)\s+[\w.~+/=-]+/gi, replace: '$1 [token]' },
  { pattern: /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, replace: '[token]' },
  // key=value / "key": "value" pairs whose key names a secret (a scheme the rule above kept stays).
  {
    pattern:
      /\b(password|passwd|secret|token|api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|code)(["']?\s*[:=]\s*["']?)(?!(?:Bearer|Basic|Token)\b|\[)[^\s"',;&]+/gi,
    replace: '$1$2[redacted]',
  },
  // User folders in paths (macOS, Linux, Windows).
  { pattern: /(\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^/\\\s]+/g, replace: '$1[user]' },
  // UUIDs, then long hex or base64-ish runs (hashes, keys, opaque ids).
  { pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, replace: '[id]' },
  {
    pattern: /\b[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*[A-Za-z][A-Za-z0-9_-]{22,}\b|\b[0-9a-f]{24,}\b/gi,
    replace: '[redacted]',
  },
  // Long digit runs (phone, card, account numbers); short numbers (line:column, counts) stay.
  { pattern: /\+?\d[\d -]{7,}\d/g, replace: '[number]' },
];

/** `text` with every rule applied. */
export function scrubText(text: string): string {
  let out = text;
  for (const rule of SCRUB_RULES) {
    out = out.replace(rule.pattern, rule.replace);
  }
  return out;
}

export function scrubMessage(message: string): string {
  const scrubbed = scrubText(message);
  return scrubbed.length > SCRUB_LIMITS.message ? `${scrubbed.slice(0, SCRUB_LIMITS.message)}…` : scrubbed;
}

export function scrubStack(stack: string | undefined | null): string | null {
  if (stack === undefined || stack === null || stack === '') return null;
  const lines = scrubText(stack).split('\n').slice(0, SCRUB_LIMITS.stackLines).join('\n');
  return lines.length > SCRUB_LIMITS.stack ? lines.slice(0, SCRUB_LIMITS.stack) : lines;
}
