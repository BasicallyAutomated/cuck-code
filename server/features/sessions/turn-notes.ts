/**
 * Notes for a session's next turn: something that happened while the session was not looking, said to the agent at
 * the start of its next turn (before the person's words). Two sources fill it: a hub card's outcome (hub API 2.3,
 * server/features/app-link/hub-tools/notes.ts, its words from the hub fenced as data) and a deploy's outcome told
 * while no turn of the session ran (D.7, server/features/deploys/notes.ts).
 *
 * A source is planted by its module (like the memory bridge's reader), so sessions imports no module of the link. A
 * note is handed over once: read when the turn is put together, and marked delivered only once that turn has started
 * (`delivered()`), so a turn that fails to start leaves its notes for the next one.
 */
import type { AppServices } from '../../core/module.ts';

export interface TurnNote {
  readonly id: string;
  readonly body: string;
}

export interface TurnNotesSource {
  /** The session's waiting notes, oldest first (still waiting until `delivered`). */
  peek(services: AppServices, sessionId: string): Promise<readonly TurnNote[]>;
  /** Marks these notes delivered: the turn that carries them started. */
  delivered(services: AppServices, ids: readonly string[]): Promise<void>;
}

/** A turn's content with its notes before it, and the call that marks them delivered once the turn started. */
export interface TurnNotes {
  readonly content: string;
  delivered(): Promise<void>;
}

const sources = new Map<string, TurnNotesSource>();

/** The hub cards' source (the first one; kept under its own key). */
export function setTurnNotesSource(next: TurnNotesSource | null): void {
  plantTurnNotesSource('hub-cards', next);
}

/** Plants (or, with null, removes) one source of notes under its key: a deploy's outcome is another (D.7). */
export function plantTurnNotesSource(key: string, next: TurnNotesSource | null): void {
  if (next === null) sources.delete(key);
  else sources.set(key, next);
}

/** The turn's content with the session's waiting notes before it (the content as it was when there are none). */
export async function turnNotesFor(services: AppServices, sessionId: string, content: string): Promise<TurnNotes> {
  const found: { readonly from: TurnNotesSource; readonly notes: readonly TurnNote[] }[] = [];
  for (const from of sources.values()) {
    try {
      const notes = await from.peek(services, sessionId);
      if (notes.length > 0) found.push({ from, notes });
    } catch (error) {
      services.log.warn({ err: error, sessionId }, 'sessions: the notes for the next turn could not be read');
    }
  }
  if (found.length === 0) return { content, delivered: () => Promise.resolve() };
  const bodies = found.flatMap((entry) => entry.notes.map((n) => n.body));
  return {
    content: `${bodies.join('\n\n')}\n\n${content}`,
    async delivered() {
      for (const { from, notes } of found) {
        try {
          await from.delivered(
            services,
            notes.map((n) => n.id),
          );
        } catch (error) {
          // Said again next turn rather than lost.
          services.log.warn({ err: error, sessionId }, 'sessions: the notes of a started turn could not be marked');
        }
      }
    },
  };
}

/** `turnNotesFor`, delivered at once: for a caller whose turn has already started (and the proofs). */
export async function withTurnNotes(services: AppServices, sessionId: string, content: string): Promise<string> {
  const notes = await turnNotesFor(services, sessionId, content);
  await notes.delivered();
  return notes.content;
}
