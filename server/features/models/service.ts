/** The catalogue (with who could pay for each model) and the role chains. Setting a chain needs `org.manage`. */
import {
  accountServes,
  catalogueOf,
  chainFor,
  isListed,
  ROLE_INTENTS,
  knownCatalogue,
  ROLES,
  usableCatalogue,
  type Chain,
  type Role,
  effortKnob,
} from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type {
  CatalogueModel,
  ModelCatalogue,
  ModelChain,
  ModelChainInUse,
  ModelChainList,
  SetModelChainRequest,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, validation } from '../../core/errors.ts';
import { toAccountRef } from '../accounts/repo.ts';
import { usableAccounts, type AccountsEnv, type Actor } from '../accounts/service.ts';
import { modelsDb } from './chains.ts';
import { chainsInForce, statusOfEntry, type ChainsInForce } from './defaults.ts';

const CAPABILITIES = new Set<string>([
  'tools',
  'images',
  'documents',
  'reasoning',
  'embeddings',
  'rerank',
  'prompt-cache',
]);

export async function catalogue(env: AccountsEnv, actor: Actor): Promise<ModelCatalogue> {
  const now = env.now();
  const refs = (await usableAccounts(env, actor))
    .map((row) => toAccountRef(row, now))
    .filter((ref) => ref.status.kind !== 'revoked');
  // The shipped entries and what each configured vendor lists (server/core/llm/live-catalogue.ts): a shipped model its
  // vendor no longer lists is shown, but not available.
  const models: CatalogueModel[] = knownCatalogue().map((entry) => ({
    id: entry.id,
    vendor: entry.vendor,
    displayName: entry.displayName,
    tier: entry.tier,
    tierSource: entry.tierSource,
    capabilities: entry.capabilities,
    contextTokens: entry.contextTokens,
    maxOutputTokens: entry.maxOutputTokens,
    price: entry.price,
    effortControl: effortKnob(entry.vendor, entry.vendorModel) !== null,
    available: isListed(entry) && refs.some((ref) => accountServes(ref, entry.id)),
    listed: isListed(entry),
    ...(entry.embeddingDimensions === undefined ? {} : { embeddingDimensions: entry.embeddingDimensions }),
  }));
  return { models };
}

const keyOf = (chain: Pick<Chain, 'role' | 'featureKey'>): string => `${chain.role}\u0000${chain.featureKey ?? ''}`;

function toView(chain: Chain, isCustom: boolean, inForce: ChainsInForce): ModelChain {
  return {
    role: chain.role,
    featureKey: chain.featureKey,
    entries: chain.entries.map((entry) => ({
      modelId: entry.modelId,
      requires: entry.requires ?? [],
      effort: entry.effort ?? null,
      status: statusOfEntry(entry.modelId, inForce.usable, inForce.payable),
    })),
    requires: ROLE_INTENTS[chain.role].requires ?? [],
    custom: isCustom,
  };
}

/** The jobs done by ONE model (knowledge's embedder and reranker): a chain of theirs holds one entry, never more. */
export const ONE_MODEL_ROLES: ReadonlySet<Role> = new Set<Role>(['embedder', 'reranker']);

export interface ChainsOptions {
  /**
   * The Embedder's and Reranker's model in use (../knowledge-bases/ai.ts), shown on their rows; absent: not shown.
   * With no chain saved, that model IS the job's default (the server's settings), so the row lists it.
   */
  readonly inUse?: (role: 'embedder' | 'reranker') => Promise<ModelChainInUse>;
}

/** The organisation's own chains, then each job's default from its accounts and the live catalogue, each entry marked. */
export async function chains(
  db: Kysely<CoreTables>,
  env: AccountsEnv,
  actor: Actor,
  options: ChainsOptions = {},
): Promise<ModelChainList> {
  const inForce = await chainsInForce(db, env, actor);
  const own = new Set(inForce.own.map(keyOf));
  const defaults = inForce.defaults.filter((chain) => !own.has(keyOf(chain)));
  // In the jobs' own order (a saved chain keeps its place on the screen), a feature key's chain after its role's.
  const place = (chain: ModelChain): number => ROLES.indexOf(chain.role) * 2 + (chain.featureKey === null ? 0 : 1);
  const views = [
    ...inForce.own.map((chain) => toView(chain, true, inForce)),
    ...defaults.map((chain) => toView(chain, false, inForce)),
  ];
  const withInUse = await Promise.all(
    views.map(async (view): Promise<ModelChain> => {
      if (options.inUse === undefined || view.featureKey !== null) return view;
      if (view.role !== 'embedder' && view.role !== 'reranker') return view;
      const inUse = await options.inUse(view.role);
      if (view.custom) return { ...view, inUse };
      // No chain saved: the job's model is the server's (MEMORY_EMBEDDINGS_* …), so that is the default it lists.
      const entries =
        inUse.from === 'environment' && inUse.modelId !== null
          ? [{ modelId: inUse.modelId, requires: view.requires, effort: null, status: 'ok' as const }]
          : [];
      return { ...view, entries, inUse };
    }),
  );
  return { chains: withInUse.sort((a, b) => place(a) - place(b)) };
}

export async function setChain(
  db: Kysely<CoreTables>,
  env: AccountsEnv,
  actor: Actor,
  now: Date,
  body: SetModelChainRequest,
): Promise<ModelChain> {
  if (!actor.manager) throw forbidden('Only an organisation manager may change a model chain.');
  if (!ROLES.includes(body.role)) throw validation('Unknown role.');
  const featureKey = body.featureKey ?? '';
  if (featureKey.length > 80) throw validation('A feature key is at most 80 characters.');
  const known = catalogueOf();
  const usable = usableCatalogue();
  const inForce = await chainsInForce(db, env, actor, usable);
  // What the chain holds now: a retired model already in it may stay (marked); a retired model may not be ADDED.
  const before = new Set(
    (chainFor([...inForce.own, ...inForce.defaults], body.role, body.featureKey)?.entries ?? []).map(
      (entry) => entry.modelId,
    ),
  );
  for (const entry of body.entries) {
    if (!known.has(entry.modelId)) throw validation('A chain names a model that is not in the catalogue.');
    if (!usable.has(entry.modelId) && !before.has(entry.modelId))
      throw validation('Its vendor no longer lists that model, so it can’t be added to a chain.');
    const model = known.get(entry.modelId);
    const needs = ROLE_INTENTS[body.role].requires ?? [];
    if (!before.has(entry.modelId) && needs.some((need) => model?.capabilities.includes(need) !== true))
      throw validation('That model can’t do what this job needs.');
    if (entry.requires.some((need) => !CAPABILITIES.has(need))) throw validation('Unknown capability.');
  }
  if (new Set(body.entries.map((entry) => entry.modelId)).size !== body.entries.length)
    throw validation('A model is listed once in a chain.');
  // One model does the job: two embedders' vectors are never mixed, so there is no fallback to list.
  if (ONE_MODEL_ROLES.has(body.role) && body.entries.length > 1)
    throw validation('This job uses one model: replace it to change it.');
  const table = modelsDb(db);
  if (body.entries.length === 0) {
    await table
      .deleteFrom('ai_model_chains')
      .where('role', '=', body.role)
      .where('feature_key', '=', featureKey)
      .execute();
    // What applies now: for a feature key, its role's chain (the organisation's own, else the default).
    const rest = inForce.own.filter(
      (chain) => keyOf(chain) !== keyOf({ role: body.role, featureKey: body.featureKey }),
    );
    const applies = chainFor([...rest, ...inForce.defaults], body.role, null) ?? {
      role: body.role,
      featureKey: null,
      entries: [],
    };
    return toView(applies, rest.includes(applies), inForce);
  }
  const entries = body.entries.map((entry) => ({
    modelId: entry.modelId,
    requires: [...entry.requires],
    ...(entry.effort == null ? {} : { effort: entry.effort }),
  }));
  await table
    .insertInto('ai_model_chains')
    .values({
      org_id: actor.orgId,
      role: body.role,
      feature_key: featureKey,
      entries: JSON.stringify(entries),
      updated_at: now,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['org_id', 'role', 'feature_key'])
        .doUpdateSet({ entries: JSON.stringify(entries), updated_at: now }),
    )
    .execute();
  return toView({ role: body.role, featureKey: body.featureKey, entries }, true, inForce);
}
