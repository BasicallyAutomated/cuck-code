/**
 * A model the person picked runs, or the reply says why it did not (2026-11-25).
 *
 * The billing router (./billing.ts) is told a call is the person's own pick (`BilledRequest.personPicked`, set by
 * ../sessions/hosting.ts › `pinnedRequest` for the main reply's calls only). Such a call walks NO chain: only the
 * picked model may answer, on any of the person's accounts that serve it (the same model on a second account is
 * fine). When none can, the call throws `PickedModelError`, whose message says in plain words what stopped it; the
 * model port (../engine/model-port.ts) turns it into the step's text and a `model_unavailable` failure, so the turn
 * ends `failed` with what it did so far kept, and the reply offers Retry.
 *
 * A worker's model its PARENT named (start_subagent's `model`, an escalation to a model, a ladder entry) is held to the
 * same rule (`BilledRequest.parentNamed`; reported 2026-12-14: four Qwen workers answered as Claude Sonnet after each
 * Qwen call failed): the worker's turn ends failed with these words, said for its parent (`by: 'parent'`).
 *
 * The facts come from the call's own hops and the accounts it read (no prompt, answer or key is ever in them).
 */
import { accountServes, type FallbackTrigger, type HopRecord } from '@cuckcode/model-routing';
import { ProviderError } from '../../core/llm/types.ts';
import { isSelfHostedBase } from '../../core/llm/self-hosted.ts';
import { listOf, statusOf, toAccountRef, type AccountRow } from './repo.ts';
import { FirstWordTimeout, minutes } from './first-word.ts';
import { keyRecheckMs } from './key-check.ts';

/** Who named the model that must answer: the person (their pick), or a worker's parent. */
export type PickedBy = 'person' | 'parent';

/** What stopped the picked model, in a word the reply's words are built from. */
export type PickedModelCause =
  | 'not-offered'
  | 'no-account'
  | 'account-limited'
  | 'rate-limited'
  | 'spend-limit'
  | 'blocked'
  | 'no-capability'
  | 'unreachable'
  | 'timeout'
  | 'vendor-error';

export class PickedModelError extends Error {
  readonly modelId: string;
  readonly modelName: string;
  readonly reason: PickedModelCause;
  /** The plain words after "couldn't answer: ". */
  readonly why: string;
  readonly by: PickedBy;
  constructor(modelId: string, modelName: string, reason: PickedModelCause, why: string, by: PickedBy = 'person') {
    super(by === 'person' ? pickedModelMessage(modelName, why) : namedModelMessage(modelName, why));
    this.name = 'PickedModelError';
    this.modelId = modelId;
    this.modelName = modelName;
    this.reason = reason;
    this.why = why;
    this.by = by;
  }

  /** The same failure, said for `by`. */
  for(by: PickedBy): PickedModelError {
    return by === this.by ? this : new PickedModelError(this.modelId, this.modelName, this.reason, this.why, by);
  }
}

/**
 * "Qwen3.8 27B (local) couldn't answer: its account 'buildbox local models' was refused its key at 20:58 UTC. Nothing
 * else answered in its place. Pick another model and press Retry, or fix the account in Settings › AI accounts."
 */
export function pickedModelMessage(modelName: string, why: string): string {
  return (
    `${modelName} couldn't answer: ${why}. Nothing else answered in its place. Pick another model and press Retry, ` +
    'or fix the account in Settings › AI accounts.'
  );
}

/**
 * "Qwen4 35B-A3B (local, 256K) couldn't answer: the server at 10.20.12.141:8000 didn't answer. Nothing else answered
 * in its place: this worker runs only on the model its parent named. …" (what a worker's turn ends with, for its parent).
 */
export function namedModelMessage(modelName: string, why: string): string {
  return (
    `${modelName} couldn't answer: ${why}. Nothing else answered in its place: this worker runs only on the model its ` +
    'parent named. Start the worker again on another model, or ask the person to fix the account in Settings › AI accounts.'
  );
}

/** What the call saw while it tried the picked model: its hops, the accounts it read, the last vendor failure. */
export interface PickTrace {
  readonly hops: readonly HopRecord[];
  readonly rows: readonly AccountRow[];
  readonly failure: unknown;
}

const clock = (at: Date | string): string => `${new Date(at).toISOString().slice(11, 16)} UTC`;

/** "the server at 10.20.12.141" for a model server of the person's own; "its vendor" for a hosted one. */
function whereOf(row: AccountRow | undefined): string {
  if (row?.base_url === null || row?.base_url === undefined) return 'its vendor';
  let host: string;
  try {
    host = new URL(row.base_url).host;
  } catch {
    return 'its server';
  }
  return isSelfHostedBase(row.base_url) ? `the server at ${host}` : `its vendor (${host})`;
}

/** An account's limit in words: "was refused its key at 20:58 UTC (re-checking every 2 min)". */
function limitWords(row: AccountRow, now: Date): string | null {
  const status = statusOf(row, now);
  const since = row.last_limit_at === null ? '' : ` at ${clock(row.last_limit_at)}`;
  const until = (iso: string | null): string => (iso === null ? '' : ` until ${clock(iso)}`);
  if (status.kind === 'over-budget') return `its account '${row.label}' is over its budget${until(status.until)}`;
  if (status.kind === 'revoked') return `its account '${row.label}' is revoked`;
  if (status.kind !== 'limited') return null;
  switch (status.reason) {
    case 'key-rejected': {
      const again = ` (re-checking every ${String(Math.round(keyRecheckMs(row.base_url) / 60_000))} min)`;
      return `its account '${row.label}' was refused its key${since}${again}`;
    }
    case 'billing':
      // Out of credit: held a couple of minutes, and a Retry tries it again at once (./billing.ts › `personsWord`).
      return `its account '${row.label}' is out of credit (refused for billing${since}), held until ${clock(status.until)}; once it has credit, Retry tries it again at once`;
    case 'budget':
      return `its account '${row.label}' is over its budget${until(status.until)}`;
    case 'usage-limit':
      return `its account '${row.label}' is at its usage limit${until(status.until)}`;
    default:
      return `its account '${row.label}' is rate limited${until(status.until)}`;
  }
}

/**
 * The accounts that serve the model: the account a hop on it used, or an API key that serves it (named in `serves`,
 * or every model of its vendor when `serves` is empty: 2026-12-03, a Fireworks key out of credit read as "no AI
 * account of yours can pay for it" because its `serves` was empty).
 */
function accountsOf(model: string, trace: PickTrace, now: Date): AccountRow[] {
  const used = new Set(trace.hops.filter((hop) => hop.modelId === model).map((hop) => hop.accountId));
  return trace.rows.filter(
    (row) =>
      used.has(row.id) ||
      listOf(row.serves).includes(model) ||
      (row.kind === 'api-key' && accountServes(toAccountRef(row, now), model)),
  );
}

/** Why the picked model did not answer, as `PickedModelError`, from what the call saw. */
export function pickedModelFailure(
  model: { readonly id: string; readonly name: string },
  trace: PickTrace,
  now: Date,
): PickedModelError {
  const fail = (reason: PickedModelCause, why: string) => new PickedModelError(model.id, model.name, reason, why);
  const hops = trace.hops.filter((hop) => hop.modelId === model.id && hop.trigger !== null);
  const last = hops.at(-1);
  const rowOf = (hop: HopRecord | undefined): AccountRow | undefined =>
    hop?.accountId === null || hop === undefined ? undefined : trace.rows.find((row) => row.id === hop.accountId);
  const failure = trace.failure;
  if (failure instanceof ProviderError) {
    const row = rowOf([...hops].reverse().find((hop) => hop.accountId !== null));
    const status = failure.evidence.status === undefined ? '' : `, HTTP ${String(failure.evidence.status)}`;
    // A hop that never said a word (./first-word.ts): how long it was waited for.
    if (failure instanceof FirstWordTimeout)
      return fail('timeout', `${whereOf(row)} did not start answering in ${minutes(failure.waitedMs)}`);
    if (failure.failure === 'timeout') return fail('timeout', `${whereOf(row)} took too long to answer`);
    if (failure.failure === 'unavailable' && failure.evidence.status === undefined)
      return fail('unreachable', `${whereOf(row)} didn't answer`);
    if (failure.failure === 'rate_limited')
      return fail('rate-limited', `${row === undefined ? 'it' : `its account '${row.label}'`} is rate limited`);
    return fail('vendor-error', `${whereOf(row)} answered with an error (${failure.failure}${status})`);
  }
  const trigger: FallbackTrigger | null = last?.trigger ?? null;
  if (trigger === 'rate-limit') {
    const row = rowOf(last);
    return fail(
      'rate-limited',
      `${row === undefined ? 'it' : `its account '${row.label}'`} is rate limited (it was tried again once)`,
    );
  }
  if (trigger === 'blocked') {
    const detail = last?.detail ?? 'the AI policy';
    return detail.startsWith('spend limit')
      ? fail('spend-limit', `its ${detail} is reached, and only a cheaper model may run`)
      : fail('blocked', `it is blocked for this work (${detail})`);
  }
  if (trigger === 'missing-capability')
    return fail('no-capability', `it can't do what this message needs (${last?.detail ?? 'a capability'})`);
  if (trigger === 'not-listed')
    return fail('not-offered', 'its vendor no longer lists it, or its server is not answering');
  // An account problem: say the account and its limit, when one is known.
  const limited = accountsOf(model.id, trace, now)
    .map((row) => limitWords(row, now))
    .filter((words): words is string => words !== null);
  if (limited.length > 0) return fail('account-limited', limited.join('; '));
  if (last?.detail === 'no usable credential') return fail('no-account', 'its account has no usable key');
  if (hops.some((hop) => hop.detail === 'no-account') || accountsOf(model.id, trace, now).length === 0)
    return fail('no-account', 'no AI account of yours can pay for it');
  return fail('vendor-error', last?.detail ?? 'it did not answer');
}
