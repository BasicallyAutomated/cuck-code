/**
 * Whether any AI may read an imported project (A2d.3, A2d.6), decided once before the analysis starts. The analysis is
 * `off`, with the reason the import card shows, when:
 *
 *   no-model         this server has no model for imports (`AnalysisDeps.model` null)
 *   no-organisation  there is no organisation to bill (the ledger is an organisation's)
 *   not-asked        the import was asked to run none (`CodeImportProjectRequest.analysis: false`): the item starts
 *                    with `NOT_ASKED` as its analysis, and nothing after reads a model
 *   blocked          the blocks chosen on the form are not the project's yet (a server that keeps no blocks), or
 *                    every model the organisation's AI policy allows is blocked for the project: `detail` is the
 *                    blocks' and the policy's own sentences ("anthropic is blocked for this project.")
 *
 * Otherwise the analysis runs, and each of its calls still asks the same governance (./model.ts): a vendor that is
 * blocked while another is not is skipped by the chain, never called.
 */
import { catalogueOf, hasCapabilities, type Catalogue } from '@cuckcode/model-routing';
import type { CodeImportAnalysis, CodeImportAnalysisOff } from '../../../../src/api/contract/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { IMPORT_FEATURE_KEY, type AnalysisGovernance } from './model.ts';

/** The analysis an item asked to run none starts with (and keeps: the gate reads it before anything else). */
export const NOT_ASKED: CodeImportAnalysis = {
  status: 'off',
  budgetUsd: 0,
  costUsd: 0,
  runs: [],
  off: { cause: 'not-asked', detail: null },
};

/** The `not-asked` reason when the item's analysis says it asked for none, else null. */
export const notAsked = (analysis: CodeImportAnalysis | null): CodeImportAnalysisOff | null =>
  analysis?.off?.cause === 'not-asked' ? analysis.off : null;

export interface GateInput {
  readonly services: AppServices;
  readonly userId: string;
  readonly orgId: string | null;
  readonly projectId: string;
  /** The item's chosen blocks are not saved as the project's (./blocks.ts `blocksPending`). */
  readonly blocksPending: boolean;
}

/** Why no AI may read the project, or null when the analysis may run. */
export async function analysisOff(
  deps: { readonly model: unknown; readonly blocked: AnalysisGovernance | null },
  input: GateInput,
  catalogue: Catalogue = catalogueOf(),
): Promise<CodeImportAnalysisOff | null> {
  if (deps.model === null) return { cause: 'no-model', detail: null };
  if (input.orgId === null) return { cause: 'no-organisation', detail: null };
  if (input.blocksPending) return { cause: 'blocked', detail: null };
  if (deps.blocked === null) return null;
  const governance = await deps.blocked(
    input.services.db,
    {
      orgId: input.orgId,
      userId: input.userId,
      projectId: input.projectId,
      context: null,
      featureKey: IMPORT_FEATURE_KEY,
    },
    input.services.now,
  );
  // A server without the governance tables keeps no blocks and no policy: nothing to honour.
  if (governance === null) return null;
  // The subagents call tools: only a model that can is one the analysis could use.
  const usable = [...catalogue.values()].filter((entry) => hasCapabilities(entry, ['tools']));
  const refusals = usable.map((entry) => governance.refusal(entry.id));
  if (usable.length === 0 || refusals.some((refusal) => refusal === null)) return null;
  const words = [...new Set(refusals.filter((refusal) => refusal !== null))];
  return { cause: 'blocked', detail: words.join(' ') };
}
