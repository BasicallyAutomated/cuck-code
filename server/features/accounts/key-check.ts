/**
 * Is an account's key really refused? One cheap, read-only question to its vendor: `GET <base>/models` with the same
 * key, 5 seconds at most. The billing router asks it before it marks a key refused (./billing.ts), the re-check
 * (./key-recheck.ts) asks it while a refused key is held, and Settings › AI accounts asks it from "Check now".
 *
 * Why it exists (apphost, 2026-11-25): one 401 marked a person's own model server's key refused for an hour, and every
 * turn they had pinned to its model ran silently on another model. A single refusal is not proof: a server restarting,
 * a proxy between, or a moment's confusion answers 401 too. The vendor's own answer to the same key, a moment later,
 * is.
 *
 *  - `ok`: the vendor answered 2xx: the key works.
 *  - `refused`: it answered 401 or 403: the key is bad.
 *  - `unknown`: anything else (unreachable, a 5xx, no key check for this vendor): nothing either way.
 *
 * The key goes in the request header to its own vendor and nowhere else; the answer's detail is the status and the
 * first 200 characters of the body, scrubbed of anything shaped like a credential.
 */
import type { VendorKind } from '@cuckcode/model-routing';
import { FIREWORKS_BASE_URL } from '../../core/llm/providers/fireworks.ts';
import { isSelfHostedBase } from '../../core/llm/self-hosted.ts';
import { scrubShapes, type Secret } from '../../core/secrets/index.ts';

export interface KeyCheck {
  readonly outcome: 'ok' | 'refused' | 'unknown';
  /** The vendor's HTTP status; null when it did not answer. */
  readonly status: number | null;
  /** What it said: the status and the first 200 characters of its body (scrubbed), or why there was no answer. */
  readonly detail: string;
}

export interface KeyCheckTarget {
  readonly vendor: VendorKind;
  readonly baseUrl: string | null;
  readonly secret: Secret | null;
}

export type KeyProbe = (target: KeyCheckTarget) => Promise<KeyCheck>;

export const KEY_CHECK_TIMEOUT_MS = 5000;
/** How often a refused key on the person's own machine or network is asked again (a gateway restarts quickly). */
export const KEY_RECHECK_LOCAL_MS = 2 * 60_000;
/** How often a refused key of a hosted vendor is asked again. */
export const KEY_RECHECK_HOSTED_MS = 15 * 60_000;

/** How often a refused key is asked again: 2 minutes for a local or LAN base, 15 for a hosted vendor. */
export function keyRecheckMs(baseUrl: string | null): number {
  return baseUrl !== null && isSelfHostedBase(baseUrl) ? KEY_RECHECK_LOCAL_MS : KEY_RECHECK_HOSTED_MS;
}

/** A little past the next re-check, so a held key never lapses between two checks (./key-recheck.ts). */
export const KEY_HOLD_GRACE_MS = 60_000;

/** Until when a refused key is held: its next re-check (2 min local, 15 hosted), plus the grace. */
export function keyHoldUntil(baseUrl: string | null, now: Date): string {
  return new Date(now.getTime() + keyRecheckMs(baseUrl) + KEY_HOLD_GRACE_MS).toISOString();
}

/** The status and the start of a vendor's answer, as a hop's or a check's detail says it. */
export function vendorWords(status: number | null, body: string): string {
  const text = scrubShapes(body.replace(/\s+/g, ' ').trim()).slice(0, 200);
  return `${status === null ? 'no status' : `HTTP ${String(status)}`}${text === '' ? '' : ` ${text}`}`;
}

/** Where the vendor lists its models, and how the key is sent; null: this vendor has no key check. */
function modelsRequest(
  target: KeyCheckTarget,
): { readonly url: string; readonly headers: Record<string, string> } | null {
  const key = target.secret?.reveal();
  const bearer: Record<string, string> = key === undefined || key === '' ? {} : { authorization: `Bearer ${key}` };
  const trim = (base: string) => base.replace(/\/+$/, '');
  switch (target.vendor) {
    case 'anthropic':
      return key === undefined
        ? null
        : {
            url: `${trim(target.baseUrl ?? 'https://api.anthropic.com')}/v1/models`,
            headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          };
    case 'openai-compatible':
      return { url: `${trim(target.baseUrl ?? 'https://api.openai.com/v1')}/models`, headers: bearer };
    case 'fireworks':
      return { url: `${trim(target.baseUrl ?? FIREWORKS_BASE_URL)}/models`, headers: bearer };
    case 'local':
      return target.baseUrl === null ? null : { url: `${trim(target.baseUrl)}/models`, headers: bearer };
    case 'ollama':
    case 'cloudflare':
    case 'aimlapi':
      return null;
  }
}

/** The real check: one `GET <base>/models` with the account's key, 5 s at most. Never throws. */
export async function probeAccountKey(target: KeyCheckTarget): Promise<KeyCheck> {
  const request = modelsRequest(target);
  if (request === null) return { outcome: 'unknown', status: null, detail: 'no key check for this vendor' };
  try {
    const response = await fetch(request.url, {
      method: 'GET',
      headers: { accept: 'application/json', ...request.headers },
      signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
      redirect: 'error',
    });
    const body = await response.text().catch(() => '');
    const detail = vendorWords(response.status, response.ok ? '' : body);
    if (response.ok) return { outcome: 'ok', status: response.status, detail };
    if (response.status === 401 || response.status === 403)
      return { outcome: 'refused', status: response.status, detail };
    return { outcome: 'unknown', status: response.status, detail };
  } catch (error) {
    const why = error instanceof Error && error.name === 'TimeoutError' ? 'no answer in 5 s' : 'unreachable';
    return { outcome: 'unknown', status: null, detail: why };
  }
}

/** A check's result in a hop's words: "answered HTTP 200", "refused (HTTP 401 …)", "could not tell (unreachable)". */
export function checkWords(check: KeyCheck): string {
  if (check.outcome === 'ok') return `answered ${check.detail}`;
  if (check.outcome === 'refused') return `refused (${check.detail})`;
  return `could not tell (${check.detail})`;
}
