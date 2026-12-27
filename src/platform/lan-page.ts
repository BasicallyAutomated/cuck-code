/**
 * `Platform.lanPage` (2026-11-19): the page the desktop app serves on the person's network changing its own
 * password. Present only on that page, which the engine's gateway marks (`ENGINE_PAGE_META`). It posts to the page's
 * own origin (`ENGINE_PAGE_PASSWORD_PATH`, server/core/lan/page-password.ts) with the page's session cookie; the
 * browser sends this page's Origin, and the body is JSON, which the gateway requires.
 */
import { ENGINE_PAGE_META, ENGINE_PAGE_PASSWORD_PATH } from '../api/worker/local-engine.ts';
import type { LanPagePasswordRefusal, PlatformLanPage } from './types.ts';

const REFUSALS: readonly LanPagePasswordRefusal[] = [
  'wrong-origin',
  'json-required',
  'no-password',
  'signed-out',
  'locked',
  'too-large',
  'invalid',
  'wrong-password',
  'password-length',
  'mismatch',
  'failed',
];

const refusalOf = (value: unknown): LanPagePasswordRefusal => REFUSALS.find((known) => known === value) ?? 'failed';

/** The page's own password change, or undefined when this document is not the page the engine serves. */
export function createLanPage(doc: Pick<Document, 'querySelector'> = globalThis.document): PlatformLanPage | undefined {
  if ((doc.querySelector(`meta[name="${ENGINE_PAGE_META}"]`) ?? null) === null) return undefined;
  return {
    async changePassword(change) {
      let response: Response;
      try {
        response = await fetch(ENGINE_PAGE_PASSWORD_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ current: change.current, password: change.password, confirm: change.confirm }),
        });
      } catch (reason) {
        throw new Error('failed', { cause: reason });
      }
      const body: unknown = await response.json().catch(() => null);
      const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
      if (!response.ok || record['changed'] !== true) throw new Error(refusalOf(record['error']));
      const signedOut = record['signedOut'];
      return { signedOut: typeof signedOut === 'number' ? signedOut : 0 };
    },
  };
}
