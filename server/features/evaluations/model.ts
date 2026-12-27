/**
 * The model an evaluation runs on in the server: billed through the asking person's pools, filed on the ledger under
 * the feature `evaluations` (the same pattern as the supervisor's judgment, ../supervisor/judgment.ts), outside any
 * transaction. The verifier passes a scripted port instead.
 */
import type { ModelPort } from '@cuckcode/agent-runtime';
import { accountServes } from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { sealingKey } from '../accounts/context.ts';
import { toAccountRef } from '../accounts/repo.ts';
import { usableAccounts } from '../accounts/service.ts';
import { billedModelPort } from '../engine/model-port.ts';

export const EVALUATIONS_FEATURE_KEY = 'evaluations';

export function serverEvalModel(
  services: AppServices,
  owner: { readonly userId: string; readonly orgId: string },
): ModelPort {
  return {
    async *stream(request) {
      // SQLite has ONE connection: the call is NOT held in a transaction, or every other request of the app would
      // wait on the connection while the model answers (as the sessions do: ../sessions/hosting.ts).
      const port = billedModelPort({
        billing: {
          env: { db: services.db, key: sealingKey(services), now: services.now },
          actor: { userId: owner.userId, orgId: owner.orgId, manager: false, roleId: '' },
        },
        featureKey: EVALUATIONS_FEATURE_KEY,
        maxOutputTokens: 4000,
      });
      yield* port.stream(request);
    },
  };
}

/** Whether an account the person may bill to serves this model (else the suite is not run: nothing could answer). */
export type CanPay = (
  db: Kysely<CoreTables>,
  owner: { readonly userId: string; readonly orgId: string },
  modelId: string,
) => Promise<boolean>;

export function serverCanPay(services: AppServices): CanPay {
  return async (db, owner, modelId) => {
    const now = services.now();
    const rows = await usableAccounts(
      { db, key: sealingKey(services), now: services.now },
      { userId: owner.userId, orgId: owner.orgId, manager: false, roleId: '' },
    );
    return rows
      .map((row) => toAccountRef(row, now))
      .some((ref) => ref.status.kind !== 'revoked' && accountServes(ref, modelId));
  };
}
