/**
 * The agents on a shared copy and what waits for each (A4g.9): `emit` puts an event into the inbox of every agent the
 * broadcast rule names, and an agent's next step drains its inbox. People have no inbox: their browser reads the
 * copy's state by revision (./people-api.ts).
 */
import type { CoEditEvent, Participant } from './types.ts';

/** Who receives an event: every agent on the file (the real rule). */
export type Broadcast = (
  event: CoEditEvent,
  participants: readonly string[],
  actor: string | null,
) => readonly string[];
export const EVERYONE: Broadcast = (_event, participants) => participants;

const INBOX_LIMIT = 200;

export class Inboxes {
  readonly #participants = new Map<string, Participant>();
  readonly #inboxes = new Map<string, CoEditEvent[]>();
  readonly #broadcast: Broadcast;

  constructor(broadcast: Broadcast = EVERYONE) {
    this.#broadcast = broadcast;
  }

  has(agentId: string): boolean {
    return this.#participants.has(agentId);
  }

  ids(): readonly string[] {
    return [...this.#participants.keys()];
  }

  list(): readonly Participant[] {
    return [...this.#participants.values()];
  }

  add(participant: Participant): void {
    this.#participants.set(participant.agentId, participant);
    this.#inboxes.set(participant.agentId, []);
  }

  /** The agent called in at `at` (it is still here). */
  touch(agentId: string, at: number): void {
    const found = this.#participants.get(agentId);
    if (found !== undefined) this.#participants.set(agentId, { ...found, lastSeenAt: at });
  }

  remove(agentId: string): void {
    this.#participants.delete(agentId);
    this.#inboxes.delete(agentId);
  }

  emit(event: CoEditEvent, actor: string | null): void {
    for (const agentId of this.#broadcast(event, this.ids(), actor)) {
      const inbox = this.#inboxes.get(agentId);
      if (inbox === undefined) continue;
      inbox.push(event);
      if (inbox.length > INBOX_LIMIT) inbox.shift();
    }
  }

  drain(agentId: string): readonly CoEditEvent[] {
    const inbox = this.#inboxes.get(agentId) ?? [];
    this.#inboxes.set(agentId, []);
    return inbox;
  }
}
