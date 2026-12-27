/**
 * The chains in force for an organisation: its own rows, then each job's default built from the accounts it can bill
 * and the models the vendors still list (`defaultChains` in @cuckcode/model-routing). A default is never stored, so
 * an untouched job follows a new key or a retired model on the next call; a chain a person edited is a row and is
 * never rewritten. Also what each entry of a chain can do here: run, wait for an account, or nothing (retired).
 */
import {
  accountServes,
  chainFor,
  defaultChains,
  liveCatalogue,
  usableCatalogue,
  type Catalogue,
  type Chain,
  type Role,
} from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { toAccountRef } from '../accounts/repo.ts';
import { usableAccounts, type AccountsEnv, type Actor } from '../accounts/service.ts';
import { loadChains } from './chains.ts';

/** What a chain entry can do here: `ok`, `no-account` (no account this person can bill serves it), `not-listed`. */
export type ChainEntryStatus = 'ok' | 'no-account' | 'not-listed';

/** Whether an account this actor can bill (not revoked) serves a model: the catalogue's `available` test. */
export async function payableModels(env: AccountsEnv, actor: Actor): Promise<(modelId: string) => boolean> {
  const now = env.now();
  const refs = (await usableAccounts(env, actor))
    .map((row) => toAccountRef(row, now))
    .filter((ref) => ref.status.kind !== 'revoked');
  return (modelId) => refs.some((ref) => accountServes(ref, modelId));
}

/** Each job's default, from the usable catalogue and who can pay. */
export function defaultsFor(usable: Catalogue, payable: (modelId: string) => boolean): Chain[] {
  return defaultChains({ models: [...usable.values()], payable, createdAt: liveCatalogue().createdAt });
}

export interface ChainsInForce {
  /** The organisation's own chains (rows). */
  readonly own: readonly Chain[];
  /** Each job's default that no row replaces is read after `own` (`chainFor` takes the first match). */
  readonly defaults: readonly Chain[];
  readonly usable: Catalogue;
  readonly payable: (modelId: string) => boolean;
}

/**
 * The chain a call of `role` (and `featureKey`) runs on: the person's own first (their feature chain, else their role
 * chain), then the shipped defaults the same way. One list searched feature-first let a shipped `memory` chain beat
 * the person's own `extractor` chain (2026-11-26: memory extraction stayed on Fireworks after the owner set local
 * Qwen for it).
 */
export function chainInForce(
  inForce: Pick<ChainsInForce, 'own' | 'defaults'>,
  role: Role,
  featureKey: string | null,
): Chain | null {
  return chainFor(inForce.own, role, featureKey) ?? chainFor(inForce.defaults, role, featureKey);
}

export async function chainsInForce(
  db: Kysely<CoreTables>,
  env: AccountsEnv,
  actor: Actor,
  usable: Catalogue = usableCatalogue(),
): Promise<ChainsInForce> {
  const payable = await payableModels(env, actor);
  return { own: await loadChains(db), defaults: defaultsFor(usable, payable), usable, payable };
}

export function statusOfEntry(
  modelId: string,
  usable: Catalogue,
  payable: (modelId: string) => boolean,
): ChainEntryStatus {
  if (!usable.has(modelId)) return 'not-listed';
  return payable(modelId) ? 'ok' : 'no-account';
}
