/**
 * The organisation this device acts in (accounts phase 2e; decided 2026-12-02: chosen per device; capability
 * `code.localMode`). The choice lives in device storage (`STORAGE_KEYS.account`) and is read once per load, as the
 * services start (src/app/services.ts): api.worker then sends it with every engine request as `x-cuck-account` and on
 * the realtime socket as `?account=` (src/api/worker/local-engine.ts › ACCOUNT_HEADER). The engine honours it only for
 * a member: anyone else's requests are in their personal organisation, and `listMyOrganizations` answers which one a
 * request resolved to (`currentId`), so the menu ticks what the engine did, never what was stored.
 *
 * Choosing another organisation stores it and reloads the app (`chooseAccount`): every organisation-scoped query,
 * cache and socket starts clean in the new one. The personal organisation is no choice at all (nothing is sent: the
 * engine's default), so choosing it forgets the stored one.
 */
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import type { MyOrganization } from '../../../api/contract/index.ts';
import { accountChoiceOf } from '../../../api/worker/local-engine.ts';
import { storageGet, storageRemove, storageSet } from '../../../lib/storage.ts';

/** Whether this build has organisations to act in (local mode: the engine's people and organisations). */
export const ACCOUNTS_ON: boolean = CAPABILITIES.code.enabled && CAPABILITIES.code.localMode;

/** Reloads the app (a seam: tests hand in their own). */
export type Reload = () => void;

const reloadPage: Reload = () => {
  window.location.reload();
};

/** The stored choice when it is a well-formed organisation id; null when there is none or accounts are off here. */
export function readAccountChoice(): string | null {
  if (!ACCOUNTS_ON) return null;
  return accountChoiceOf(storageGet(STORAGE_KEYS.account));
}

/**
 * Acts in `organization` on this device from now on: stores it (the personal one clears the choice) and reloads the
 * app in it. Choosing the one the engine already acts in changes nothing, but a personal one still forgets a stale
 * choice (an organisation the person has left). False, with nothing reloaded, when storage refused the write.
 */
export function chooseAccount(
  organization: Pick<MyOrganization, 'id' | 'personal'>,
  currentId: string | null,
  reload: Reload = reloadPage,
): boolean {
  if (organization.personal) {
    storageRemove(STORAGE_KEYS.account);
    if (organization.id !== currentId) reload();
    return true;
  }
  if (organization.id === currentId) return true;
  if (!storageSet(STORAGE_KEYS.account, organization.id)) return false;
  reload();
  return true;
}
