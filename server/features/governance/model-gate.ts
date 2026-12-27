/**
 * What the model port asks before and after every call (A4b.1, A4b.2, A4b.4): the organisation's AI policy and the
 * blocks on the work's vendor decide which models the chain may walk, the monthly ceiling decides whether the call
 * may run at all, and what happened is written on the data trail under the surface the call came from.
 *
 * Loaded once per call on the call's own handle (a person's row-level-security transaction): the person's
 * organisation's policy and blocks, and the project's blocks when the person can see the project.
 */
import { catalogueOf, vendorOfModel, type Catalogue, type HopRecord } from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type { LedgerContext } from '@cuckcode/agent-runtime';
import type { DataTrailSurface } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { blockRefusal, ceilingRefusal, policyRefusal, type AppliedBlock } from './rules.ts';
import { governancePresent, loadBlocks, loadPolicy, monthSpend, recordTrail, type TrailEntry } from './store.ts';

export interface ModelCallScope {
  readonly orgId: string | null;
  readonly userId: string;
  readonly projectId: string | null;
  readonly context: LedgerContext | null;
  /** The ledger feature (`supervisor` files a supervisor's calls under its own surface). */
  readonly featureKey: string | null;
}

export interface ModelGovernance {
  /** Why `modelId` may not serve this call (a block on its vendor, the policy), or null. */
  readonly refusal: (modelId: string) => string | null;
  /** Why the call is refused before any model is asked (the monthly ceiling), or null. */
  readonly callRefusal: string | null;
  /** Writes the trail rows of a call that answered (`hops`: its blocked skips too) or was refused. */
  recordCall(outcome: {
    readonly modelId: string | null;
    readonly hops: readonly HopRecord[];
    readonly refused: string | null;
  }): Promise<void>;
}

/** The surface a call is written under, from its ledger context. */
export function surfaceOf(context: LedgerContext | null, featureKey: string | null): DataTrailSurface {
  if (featureKey === 'supervisor') return 'supervisor';
  switch (context?.kind) {
    case 'subagent':
      return 'subagent';
    case 'task':
      return 'task';
    case 'automationRun':
      return 'automation';
    case 'reviewerCheck':
      return 'reviewer';
    default:
      return 'session';
  }
}

function surfaceIdOf(context: LedgerContext | null): string | null {
  switch (context?.kind) {
    case 'subagent':
      return context.subagentId;
    case 'task':
      return context.taskId;
    case 'automationRun':
      return context.runId;
    case 'reviewerCheck':
      return context.checkId;
    case 'session':
      return context.sessionId;
    default:
      return null;
  }
}

const sessionOf = (context: LedgerContext | null): string | null =>
  context !== null && 'sessionId' in context ? context.sessionId : null;

/** The governance of one model call, or null when this server has no governance tables. */
export async function modelGovernance(
  db: Kysely<CoreTables>,
  scope: ModelCallScope,
  now: () => Date,
  options: { readonly catalogue?: Catalogue; readonly onError?: (error: unknown) => void } = {},
): Promise<ModelGovernance | null> {
  if (!(await governancePresent(db))) return null;
  const catalogue = options.catalogue ?? catalogueOf();
  const [blocks, stored, spent] = await Promise.all([
    loadBlocks(db, { orgId: scope.orgId, projectId: scope.projectId }),
    loadPolicy(db, scope.orgId),
    monthSpend(db, scope.orgId, now()),
  ]);
  return governanceOver(db, scope, now, blocks, stored.policy, spent, catalogue, options.onError);
}

export function governanceOver(
  db: Kysely<CoreTables>,
  scope: ModelCallScope,
  now: () => Date,
  blocks: readonly AppliedBlock[],
  policy: Parameters<typeof policyRefusal>[0],
  spent: number,
  catalogue: Catalogue,
  onError?: (error: unknown) => void,
): ModelGovernance {
  const refusal = (modelId: string): string | null => {
    const vendor = vendorOfModel(modelId);
    return (
      blockRefusal(blocks, { kind: 'ai-vendor', vendor }) ??
      policyRefusal(policy, { id: modelId, vendor, tier: catalogue.get(modelId)?.tier ?? null })
    );
  };
  const base = (): Omit<TrailEntry, 'destination' | 'outcome' | 'detail'> => ({
    orgId: scope.orgId,
    userId: scope.userId,
    projectId: scope.projectId,
    surface: surfaceOf(scope.context, scope.featureKey),
    surfaceId: surfaceIdOf(scope.context),
    sessionId: sessionOf(scope.context),
    destinationKind: 'ai-vendor',
    at: now(),
  });
  return {
    refusal,
    callRefusal: ceilingRefusal(policy, spent),
    async recordCall({ modelId, hops, refused }) {
      const entries: TrailEntry[] = hops
        .filter((hop) => hop.trigger === 'blocked')
        .map((hop) => ({
          ...base(),
          destination: vendorOfModel(hop.modelId),
          outcome: 'blocked' as const,
          detail: hop.detail ?? hop.modelId,
        }));
      if (modelId !== null)
        entries.push({ ...base(), destination: vendorOfModel(modelId), outcome: 'sent', detail: modelId });
      else if (refused !== null && entries.length === 0)
        entries.push({ ...base(), destination: 'any', outcome: 'blocked', detail: refused });
      await recordTrail(db, entries, onError);
    },
  };
}

/**
 * The policy and blocks of a piece of work as one predicate over catalogue ids (the ladder's `LadderGate.blocked`,
 * an import's analysis): null when this server has no governance tables.
 */
export async function modelRefusalFor(
  db: Kysely<CoreTables>,
  scope: { readonly orgId: string | null; readonly projectId: string | null },
  catalogue: Catalogue = catalogueOf(),
): Promise<((modelId: string) => string | null) | null> {
  if (!(await governancePresent(db))) return null;
  const [blocks, stored] = await Promise.all([loadBlocks(db, scope), loadPolicy(db, scope.orgId)]);
  return (modelId) => {
    const vendor = vendorOfModel(modelId);
    return (
      blockRefusal(blocks, { kind: 'ai-vendor', vendor }) ??
      policyRefusal(stored.policy, { id: modelId, vendor, tier: catalogue.get(modelId)?.tier ?? null })
    );
  };
}
