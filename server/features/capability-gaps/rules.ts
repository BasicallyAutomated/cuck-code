/**
 * The rules of a missing-tool report, as plain functions so a test can swap one for a broken copy (a mutant) and
 * see the checks catch it (verify-capability-gaps.test.ts): redaction on the way IN, the fingerprint a gap is known
 * by, who a repeat is counted against, the daily cap, the weekly window, and how a refusal is told.
 */
import { createHash } from 'node:crypto';
import type { GapReceipt } from '@cuckcode/agent-runtime/tools';

export const REDACTED = '[redacted]';
/** Different gaps one person may file a day. A repeat of a known gap is never refused: dedup bounds repeats. */
export const DAILY_GAP_CAP = 10;
export const SUMMARY_DAYS = 7;
const DAY_MS = 86_400_000;

const TOKEN_SHAPES: readonly RegExp[] = [
  /\b(?:Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16})\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  // -----BEGIN … KEY----- blocks, whole.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
/** "the password is hunter2", "api_key: abc", "TOKEN=abc": a secret-looking name, then its value. */
const SECRET_PHRASE =
  /\b([A-Za-z0-9_-]*(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|credential)[A-Za-z0-9_-]*)(\s*(?:[:=]|\bis\b|\bwas\b)\s*)(?:"[^"]*"|'[^']*'|\S+)/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_USERINFO = /(?<=[a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi;
const URL_QUERY = /(\bhttps?:\/\/[^\s?#]+)[?#]\S*/gi;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
/** Nine or more digits, however spaced or dashed: phone numbers, card numbers, national ids. */
const DIGIT_RUN = /(?<![\w.])\d(?:[ -]?\d){8,}(?![\w])/g;
/** A long opaque token: 24+ characters of one word mixing letters and digits, or 32+ hex. */
const OPAQUE = /\b(?=[A-Za-z0-9_+/=-]*\d)(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/=-]{24,}\b|\b[0-9a-f]{32,}\b/gi;
const HOME_PATH = /(\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[^/\\\s]+/g;

/** The strict pass: prose can carry a secret in words, and a gap report can afford to over-redact. */
export function redactGapText(text: string): string {
  let out = text;
  for (const shape of TOKEN_SHAPES) out = out.replace(shape, REDACTED);
  out = out.replace(SECRET_PHRASE, (_m, name: string, sep: string) => `${name}${sep}${REDACTED}`);
  out = out.replace(URL_USERINFO, '').replace(URL_QUERY, '$1');
  out = out.replace(EMAIL, '[email]');
  out = out.replace(IPV4, '[ip]');
  out = out.replace(DIGIT_RUN, '[number]');
  out = out.replace(OPAQUE, REDACTED);
  out = out.replace(HOME_PATH, '$1[user]');
  return out.replace(/\s+/g, ' ').trim();
}

/** The gap's identity: the same wording up to case, punctuation and spacing is one gap. 64 hex characters. */
export function fingerprintOf(wanted: string): string {
  const words = wanted
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return createHash('sha256').update(words).digest('hex');
}

export interface GapRules {
  readonly redact: (text: string) => string;
  readonly fingerprint: (wanted: string) => string;
  /** A repeat is the same PERSON asking again (true), never "anyone has asked this" (false would merge people). */
  readonly dedupByPerson: boolean;
  /** Distinct new gaps per person per UTC day. */
  readonly dailyCap: number;
  /** The days a weekly summary covers. */
  readonly summaryDays: number;
  /** How a report that was not saved is told. It must say `recorded: false`. */
  readonly refusal: (why: 'limit' | 'unavailable') => GapReceipt;
}

export const GAP_RULES: GapRules = {
  redact: redactGapText,
  fingerprint: fingerprintOf,
  dedupByPerson: true,
  dailyCap: DAILY_GAP_CAP,
  summaryDays: SUMMARY_DAYS,
  refusal: (why) => ({ recorded: false, why }),
};

export const startOfUtcDay = (at: Date): Date => new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);

/** The Monday (UTC) at or before `at`, as `YYYY-MM-DD`. */
export function mondayOf(at: Date): string {
  const day = startOfUtcDay(at);
  const sinceMonday = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - sinceMonday * DAY_MS).toISOString().slice(0, 10);
}
