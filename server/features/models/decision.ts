/**
 * The decision ports a reply uses (2026-11-24, docs/design/decision-models.md): for the ladder router and for
 * Auto's reviewer, the organisation's chosen decision model (./decision-settings.ts) on the first usable account of its
 * vendor (the person's own, else the organisation's that no rule closes to them), its key opened from the vault for this
 * port only. No choice, no account, or no key: no port, and the ordinary model answers as before.
 */
import {
  catalogueOf,
  decisionPortFor,
  decisionProviderOf,
  type DecisionFetch,
  type DecisionPort,
} from '@cuckcode/model-routing';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { sealingKey } from '../accounts/context.ts';
import { accountsDb } from '../accounts/repo.ts';
import { usableAccounts, vaultOf } from '../accounts/service.ts';
import { refOfAccount } from '../accounts/vault.ts';
import { decisionSettings } from './decision-settings.ts';

/** One role's decision model, ready to ask. */
export interface DecisionWiring {
  readonly port: DecisionPort;
  readonly threshold: number;
}

/** The network call: the platform's `fetch`, replaceable so a test serves the vendor's wire itself. */
const realFetch: DecisionFetch = (url, init) => fetch(url, init);
export const decisionNet: { fetch: DecisionFetch } = { fetch: realFetch };
export function resetDecisionNet(): void {
  decisionNet.fetch = realFetch;
}

export async function decisionWiringFor(
  services: AppServices,
  principal: Principal,
): Promise<{ readonly router: DecisionWiring | null; readonly reviewer: DecisionWiring | null }> {
  const org = principal.org;
  if (org === null) return { router: null, reviewer: null };
  const actor = {
    userId: principal.userId,
    orgId: org.id,
    manager: org.permissions.has('org.manage'),
    roleId: org.roleId,
  };
  try {
    return await withTenant(services.db, { userId: principal.userId, orgId: org.id }, async (db) => {
      const settings = await decisionSettings(db);
      const env = { db, key: sealingKey(services), now: services.now };
      const accounts = (await usableAccounts(env, actor)).filter((row) => row.status === 'active');
      const vault = vaultOf(env, accountsDb(db), org.id);
      const wire = async (setting: typeof settings.router): Promise<DecisionWiring | null> => {
        const entry = setting.modelId === null ? undefined : catalogueOf().get(setting.modelId);
        if (entry === undefined) return null;
        const mine = accounts.filter((row) => row.vendor === entry.vendor);
        // The person's own account first, then the organisation's.
        for (const row of [...mine.filter((r) => r.scope === 'person'), ...mine.filter((r) => r.scope !== 'person')]) {
          const secret = await vault.get(refOfAccount(row.id));
          const provider = decisionProviderOf(entry, { baseUrl: row.base_url, key: secret?.reveal() ?? null });
          if (provider !== null)
            return {
              port: decisionPortFor(provider, (url, init) => decisionNet.fetch(url, init)),
              threshold: setting.threshold,
            };
        }
        return null;
      };
      return { router: await wire(settings.router), reviewer: await wire(settings.reviewer) };
    });
  } catch (error) {
    // Never stops a reply: the ordinary router and reviewer answer. The message is the error's, never a key.
    services.log.warn({ err: error instanceof Error ? error.message : 'unknown' }, 'decision model: not available');
    return { router: null, reviewer: null };
  }
}
