/**
 * A finished turn's cards (A2.3): the permission prompts, edits to review and checkpoints a reply showed. They are
 * not steps of the turn record, so the saved transcript reads them back from the reply's saved events
 * (`agent_turn_events`, ./live.ts): each card as it LAST went out (an answered prompt, a decided edit), in the order it
 * first appeared, filed under the runtime's turn id (the reply's `turn.started`), with WHERE it first appeared: how
 * many of the turn's steps came before it (`afterStep`, stamped by the live registry), so the saved reply draws it
 * between the same steps the live one did (./view.ts › partsOf). A card saved before that stamp has none (null).
 */
import type { Part, RuntimeEvent } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { isToolRequestPart } from './tool-request.ts';
import { asOwner, type SessionOwner } from './store.ts';

/** A card of a finished turn, and how many of its steps came before it was first shown (null: not known). */
export interface PlacedCard {
  readonly part: Part;
  readonly afterStep: number | null;
}

/** Each turn's cards in a session, by turn id. */
export async function savedCards(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<ReadonlyMap<string, readonly Part[]>> {
  return partsOnly(await savedPlacedCards(services, owner, sessionId));
}

/**
 * Each turn's cards in a session, by turn id, each with where it was first shown. `runKeys`: only those replies'
 * events (a page of history reads its own replies', through the (session_id, run_key) index: a long session's every
 * card event was 338 MB and 4.9 s per page, 2026-12-21); absent, the whole session's.
 */
export async function savedPlacedCards(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  runKeys?: readonly string[],
): Promise<ReadonlyMap<string, readonly PlacedCard[]>> {
  if (runKeys?.length === 0) return new Map();
  const rows = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_turn_events')
      .select(['run_key', 'event'])
      .where('session_id', '=', sessionId)
      .$if(runKeys !== undefined, (query) => query.where('run_key', 'in', [...(runKeys ?? [])]))
      // Only the events that matter here (JSON.stringify puts `type` first): not every text delta of every reply.
      .where((eb) => eb.or([eb('event', 'like', '{"type":"part"%'), eb('event', 'like', '{"type":"turn.started"%')]))
      .orderBy('run_key')
      .orderBy('seq')
      .execute(),
  );
  return placedCardsOf(rows.map((row) => ({ runKey: row.run_key, event: JSON.parse(row.event) as RuntimeEvent })));
}

/** Pure: the cards of each reply's events, keyed by the turn id its `turn.started` names. */
export function cardsOf(
  events: readonly { readonly runKey: string; readonly event: RuntimeEvent }[],
): ReadonlyMap<string, readonly Part[]> {
  return partsOnly(placedCardsOf(events));
}

/**
 * Pure: the cards of each reply's events with where each was first shown, keyed by the turn id its `turn.started`
 * names. A card sent again (by id) takes its newest form and keeps its first place.
 */
export function placedCardsOf(
  events: readonly { readonly runKey: string; readonly event: RuntimeEvent }[],
): ReadonlyMap<string, readonly PlacedCard[]> {
  const byRun = new Map<string, { turnId: string | null; cards: PlacedCard[] }>();
  for (const { runKey, event } of events) {
    let run = byRun.get(runKey);
    if (run === undefined) {
      run = { turnId: null, cards: [] };
      byRun.set(runKey, run);
    }
    if (event.type === 'turn.started') run.turnId = event.turnId;
    else if (event.type === 'part' && !isToolRequestPart(event.part)) {
      const id = (event.part as { readonly id?: unknown }).id;
      const at = typeof id === 'string' ? run.cards.findIndex((card) => (card.part as { id?: unknown }).id === id) : -1;
      const known = at >= 0 ? run.cards[at] : undefined;
      if (known !== undefined) run.cards[at] = { part: event.part, afterStep: known.afterStep };
      else run.cards.push({ part: event.part, afterStep: event.afterStep ?? null });
    }
  }
  const out = new Map<string, readonly PlacedCard[]>();
  for (const run of byRun.values()) if (run.turnId !== null) out.set(run.turnId, run.cards);
  return out;
}

function partsOnly(placed: ReadonlyMap<string, readonly PlacedCard[]>): ReadonlyMap<string, readonly Part[]> {
  const out = new Map<string, readonly Part[]>();
  for (const [turnId, cards] of placed)
    out.set(
      turnId,
      cards.map((card) => card.part),
    );
  return out;
}
