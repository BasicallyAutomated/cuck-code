/**
 * Local model slots (2026-11-28). A model server of the person's own holds a fixed number of
 * agent slots (a llama.cpp server with two slots over one cache: one for the agent, one for helper calls), and two
 * sessions on one agent slot do not run faster: they take turns and evict each other's cache, each switch reading up
 * to ~190k tokens of prompt again (~2-3 minutes on the 5090). So a session's turn on such a model holds a place for
 * the WHOLE turn (a place per call would still alternate), and a turn that finds every place taken waits in line,
 * its reply saying the model is busy, instead. The turn's subagents run inside it and share its place; the crew's
 * own cap (`@cuckcode/agent-runtime/subagents` › createSlotQueue) governs how many of them run.
 *
 * Configured per model id (`CUCK_LOCAL_MODEL_SLOTS`: "openai/qwen3.8-27b=1, openai/qwen3.8-27b-sub=6"); a model not
 * named is not limited (a vendor's API takes what it is sent).
 */
import { createSlotQueue, type SlotQueue } from '@cuckcode/agent-runtime/subagents';
import type { AppServices } from '../../core/module.ts';

/** `model=places` pairs, comma separated; a pair that does not read (no `=`, not a positive whole number) is ignored. */
export function parseLocalSlots(text: string | undefined): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const pair of (text ?? '').split(',')) {
    const at = pair.lastIndexOf('=');
    if (at <= 0) continue;
    const model = pair.slice(0, at).trim();
    const places = Number(pair.slice(at + 1).trim());
    if (model !== '' && Number.isInteger(places) && places >= 1) out.set(model, places);
  }
  return out;
}

export interface LocalSlots {
  /** The line for a model's places, or null when the model is not limited. */
  queueFor(modelId: string | null | undefined): SlotQueue | null;
}

export function createLocalSlots(limits: ReadonlyMap<string, number>): LocalSlots {
  const queues = new Map<string, SlotQueue>();
  return {
    queueFor(modelId) {
      if (modelId === null || modelId === undefined) return null;
      const limit = limits.get(modelId);
      if (limit === undefined) return null;
      let queue = queues.get(modelId);
      if (queue === undefined) {
        queue = createSlotQueue(limit);
        queues.set(modelId, queue);
      }
      return queue;
    },
  };
}

const byServices = new WeakMap<AppServices, LocalSlots>();

/** This server's local slots, one line per limited model (process-wide: every person's sessions share them). */
export function localSlotsOf(services: AppServices): LocalSlots {
  let slots = byServices.get(services);
  if (slots === undefined) {
    slots = createLocalSlots(parseLocalSlots(services.config.CUCK_LOCAL_MODEL_SLOTS));
    byServices.set(services, slots);
  }
  return slots;
}

/**
 * Waits for a place for `holder` (the turn's run key); `waiting` is called once if the turn must wait (the reply says
 * the model is busy). Rejects if the turn is stopped while it waits.
 */
export async function waitForLocalSlot(
  queue: SlotQueue,
  holder: string,
  signal: AbortSignal,
  waiting: () => void,
): Promise<void> {
  const granted = queue.acquire(holder, signal);
  if (queue.position(holder) !== null) waiting();
  await granted;
}
