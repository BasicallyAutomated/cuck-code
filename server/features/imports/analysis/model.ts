/**
 * The analysis' production model (A2d.6): the server's billed model port (server/features/engine/model-port.ts) for the
 * importer. Each call runs inside the importer's own tenant transaction, so it is paid from the importer's pools and
 * lands on the ledger as theirs, under the feature `import` with the subagent's context; its events are relayed out
 * after the call.
 *
 * The project's blocks and the organisation's AI policy (A2d.3) reach every call through `governance`: the port's
 * chain walk SKIPS a blocked vendor's models (a `blocked` hop and trail row say so), and a call no model may serve is
 * answered with a refusal, never sent. `governance` null turns that off; only a verifier's mutant does.
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { cataloguePrice } from '@cuckcode/agent-runtime/subagents';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';
import type { AppServices } from '../../../core/module.ts';
import type { BillingDeps } from '../../accounts/billing.ts';
import { sealingKey } from '../../accounts/context.ts';
import { billedModelPort } from '../../engine/model-port.ts';
import type { ModelCallScope, ModelGovernance } from '../../governance/model-gate.ts';

/**
 * The ledger feature an import's analysis is filed under: a stable identifier, never the brand (DESIGN § Legacy project
 * import: "its AI spend filed under" the import).
 */
export const IMPORT_FEATURE_KEY = 'import';

/** The governance of one call of the analysis (the governance API's `modelGovernance` in production). */
export type AnalysisGovernance = (
  db: Kysely<CoreTables>,
  scope: ModelCallScope,
  now: () => Date,
) => Promise<ModelGovernance | null>;

/** Who the analysis reads a project for: the importer, in the organisation that was current when they started it. */
export interface AnalysisWho {
  readonly userId: string;
  readonly orgId: string | null;
}

export interface AnalysisModelContext {
  readonly services: AppServices;
  /** The blocks and the policy each call honours; null: none (a mutant). */
  readonly governance: AnalysisGovernance | null;
}

export interface BilledAnalysisModelOptions {
  /** The vendor adapter for an opened key (verify-project-import points it at a stand-in vendor). */
  readonly providerFor?: BillingDeps['providerFor'];
}

const noOrganisation = (): never => {
  throw new Error('the import analysis has no organisation to bill (the gate keeps it off)');
};

/** The production model of the analysis: the billed port for the importer, governed by the project's blocks. */
export function billedAnalysisModel(options: BilledAnalysisModelOptions = {}) {
  return (who: AnalysisWho, context: AnalysisModelContext) => {
    const { services, governance } = context;
    const orgId = who.orgId ?? noOrganisation();
    const actor = { userId: who.userId, orgId, manager: false, roleId: '' };
    const model: ModelPort = {
      async *stream(request) {
        // No transaction is held across the call: SQLite's one connection is shared by every subagent running at once
        // and by the job's own writes.
        const inScope = <T>(fn: (db: Kysely<CoreTables>) => Promise<T>): Promise<T> => fn(services.db);
        const events = await inScope(async (db) => {
          const port = billedModelPort({
            billing: {
              env: { db, key: sealingKey(services), now: services.now },
              actor,
              ...(options.providerFor === undefined ? {} : { providerFor: options.providerFor }),
            },
            featureKey: IMPORT_FEATURE_KEY,
            governance:
              governance === null
                ? null
                : await governance(
                    db,
                    {
                      orgId,
                      userId: who.userId,
                      projectId: request.ledger.projectId,
                      context: request.ledger,
                      featureKey: IMPORT_FEATURE_KEY,
                    },
                    services.now,
                  ),
          });
          const out: ModelEvent[] = [];
          for await (const event of port.stream(request)) out.push(event);
          return out;
        });
        yield* events;
      },
    };
    return { model, price: cataloguePrice() };
  };
}
