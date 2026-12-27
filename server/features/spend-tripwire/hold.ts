/**
 * What a tripped wire holds (2026-12-02): NEW billed work of the Cuck Code harness only. This app's own agent
 * and its own model calls stop; Claude Code, OpenCode and Codex sessions are never refused or stopped by it, and a $0
 * model of the person's own (`isSelfHosted`) keeps running.
 *
 *  - a new turn of this app's agent on a model that bills (`refuseTurnWhileTripped`, ../sessions/service.ts ›
 *    startInHub): refused, saying why and where to resume;
 *  - a model call of this app's (`billingHeld`, ../accounts/billing.ts): a billed model is passed over for the chain's
 *    next model, so a chain with a local model goes on there; with none, the call parks saying why;
 *  - the live turns of this app's agent on a billed model, once, when it trips (`harnessTurnsToStop`).
 *
 * Every read is the open trip (one indexed row). A wire that cannot be read (an app built without this module has no
 * table) holds nothing: never a reason to stop the person's work.
 */
import type { Kysely } from 'kysely';
import { isSelfHosted, usableCatalogue, type CatalogueEntry } from '@cuckcode/model-routing';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { onTurnReleased } from '../sessions/live.ts';
import { tripwireDb } from './repo.ts';

/** Whether a model bills when it answers: any model but a $0 one of the person's own. Unknown: it may. */
export const entryBills = (entry: CatalogueEntry | undefined): boolean => entry === undefined || !isSelfHosted(entry);

/** The same by the model's id (a turn's pick); none or Auto: routing may pick a model that bills. */
export const modelBills = (modelId: string | null | undefined): boolean =>
  entryBills(modelId === null || modelId === undefined ? undefined : usableCatalogue().get(modelId));

/** Whether the organisation's wire is tripped now. */
export async function isTripped(db: Kysely<CoreTables>, orgId: string): Promise<boolean> {
  try {
    const row = await tripwireDb(db)
      .selectFrom('spend_tripwire_trips')
      .select('id')
      .where('org_id', '=', orgId)
      .where('state', '=', 'open')
      .executeTakeFirst();
    return row !== undefined;
  } catch {
    return false;
  }
}

export const TRIPPED_TURN =
  'AI spend tripwire: billed models are paused for this organisation. An admin can resume on the Spending tab, or pick a local model for this chat.';

/** A new turn of this app's agent on a model that bills is refused while the wire is tripped (409). */
export async function refuseTurnWhileTripped(
  services: AppServices,
  orgId: string | null,
  modelId: string | null | undefined,
): Promise<void> {
  if (orgId === null || !modelBills(modelId)) return;
  if (await isTripped(services.db, orgId)) throw new HttpError('spend_paused', TRIPPED_TURN);
}

export const TRIPPED_CALL =
  'AI spend tripwire: billed models are paused for this organisation. An admin can resume on the Spending tab.';

/** A model call of this app's on this model is held: the model bills and the wire is tripped. */
export async function billingHeld(
  db: Kysely<CoreTables>,
  orgId: string,
  entry: CatalogueEntry | undefined,
): Promise<boolean> {
  return entryBills(entry) && (await isTripped(db, orgId));
}

/** The live turns of this app's agent (the Cuck Code harness), by run key, while they run. */
interface HarnessTurn {
  readonly sessionId: string;
  readonly orgId: string | null;
  readonly bills: boolean;
}
const harnessTurns = new WeakMap<AppServices, Map<string, HarnessTurn>>();

/** Records a turn of this app's agent as it starts (../sessions/service.ts › startInHub); forgotten at its release. */
export function trackHarnessTurn(
  services: AppServices,
  runKey: string,
  turn: { readonly sessionId: string; readonly orgId: string | null; readonly modelId: string | null | undefined },
): void {
  let turns = harnessTurns.get(services);
  if (turns === undefined) {
    const created = new Map<string, HarnessTurn>();
    turns = created;
    harnessTurns.set(services, created);
    onTurnReleased(services, (turnId) => {
      created.delete(turnId);
    });
  }
  turns.set(runKey, { sessionId: turn.sessionId, orgId: turn.orgId, bills: modelBills(turn.modelId) });
}

/** The organisation's live turns of this app's agent on a billed model: what a trip stops (run key → session). */
export function harnessTurnsToStop(services: AppServices, orgId: string): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [runKey, turn] of harnessTurns.get(services) ?? [])
    if (turn.orgId === orgId && turn.bills) out.set(runKey, turn.sessionId);
  return out;
}
