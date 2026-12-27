/**
 * The external-URL policy, environment-neutral: the UI library's links (packages/ui/src/primitives/LinkBase.tsx) decide what
 * renders as a link with it, and both platform adapters (src/platform) check it again before opening.
 */
import { EXTERNAL_URL_SCHEMES } from './url-policy.ts';
import { MAILTO_SCHEME, sanitizeMailto } from './mailto.ts';

/**
 * The external-URL policy shared by both adapters. It mirrors Rust's `is_external_allowed`
 * (src-tauri/src/navigation.rs) rule for rule, and tests/unit/platform/web.test.ts runs Rust's cases. Both
 * adapters open through `window.open`, so in Tauri the Rust guard (`on_new_window` → `is_external_allowed`)
 * is the boundary and this function is its mirror and an early refusal; in a browser it is the policy.
 *  - http(s) and mailto only;
 *  - http(s) without embedded credentials (`https://bank.example@evil.example` phishing);
 *  - mailto through the one shared reduction (src/lib/mailto.ts, also the markdown link policy's): refused
 *    when its decoded address holds a control character or is not UTF-8, otherwise reduced to the address
 *    plus the allowed params (subject, body), so cc/bcc/attach never survive.
 * Returns the normalized URL to open, or null when refused.
 */
export function toAllowedExternalUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!(EXTERNAL_URL_SCHEMES as readonly string[]).includes(url.protocol)) return null;
  if (url.protocol === MAILTO_SCHEME) return sanitizeMailto(url);
  if (url.username !== '' || url.password !== '') return null;
  return url.href;
}
