/**
 * What a deploy told a session, for its MODEL (D.7; self-update PLAN § 5.6). The desk's and the protocol's notices are
 * shown in the session's live reply (../sessions/hosting.ts); the agent must also READ them, or a turn resumed after
 * this app's own update goes on not knowing whether it runs on the new build or the old one. Each notice is kept here
 * (a small file beside the deploy record, on the engine's local disk) until it is delivered, once:
 *
 *  - at the session's next step boundary, if a turn of it is running (the resumed turn that asked, most often): the
 *    runtime's inbox (packages/agent-runtime/src/loop/boundary.ts);
 *  - else at the start of its next turn (../sessions/turn-notes.ts), before the person's words.
 *
 * The file is written whole and renamed into place, so a process the deploy stops mid-write keeps the old list or the
 * new one. Delivered notes are dropped from it at once; at most 50 wait per session.
 */
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import type { RuntimeOptions } from '@cuckcode/agent-runtime';
import type { TurnNote, TurnNotesSource } from '../sessions/turn-notes.ts';

const PER_SESSION = 50;

type BoundaryFn = NonNullable<RuntimeOptions['boundary']>;

interface Waiting {
  readonly id: string;
  readonly sessionId: string;
  readonly body: string;
}

export interface DeployNotes {
  /** Keeps a notice for the session's model. */
  post(sessionId: string, text: string): void;
  /** The runtime's step-boundary inbox, wrapping the host's own (`base`, the lanes' messages). */
  boundary(base: BoundaryFn | undefined): BoundaryFn;
  /** The next-turn source (../sessions/turn-notes.ts). */
  readonly nextTurn: TurnNotesSource;
  /** Every waiting note (the proof reads it). */
  waiting(): readonly Waiting[];
}

const isWaiting = (value: unknown): value is Waiting =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Waiting).id === 'string' &&
  typeof (value as Waiting).sessionId === 'string' &&
  typeof (value as Waiting).body === 'string';

/** The notes kept in `file` (null: in memory only, a test's database in memory). */
export function deployNotes(file: string | null): DeployNotes {
  let notes: Waiting[] = [];
  if (file !== null && existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      notes = Array.isArray(raw) ? raw.filter(isWaiting) : [];
    } catch {
      notes = [];
    }
  }
  const save = (): void => {
    if (file === null) return;
    const temporary = `${file}.tmp`;
    const fd = openSync(temporary, 'w', 0o600);
    try {
      writeSync(fd, JSON.stringify(notes));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, file);
  };
  const of = (sessionId: string): Waiting[] => notes.filter((n) => n.sessionId === sessionId);
  const drop = (ids: readonly string[]): void => {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    notes = notes.filter((n) => !gone.has(n.id));
    save();
  };
  return {
    post(sessionId, text) {
      const mine = of(sessionId);
      const over = mine.length + 1 - PER_SESSION;
      if (over > 0) {
        const oldest = new Set(mine.slice(0, over).map((n) => n.id));
        notes = notes.filter((n) => !oldest.has(n.id));
      }
      notes.push({ id: randomUUID(), sessionId, body: text });
      save();
    },
    boundary(base) {
      return async (session, signal, after) => {
        const theirs = base === undefined ? [] : await base(session, signal, after).catch(() => []);
        const mine = of(session.id);
        drop(mine.map((n) => n.id));
        return [...theirs, ...mine.map((n) => n.body)];
      };
    },
    nextTurn: {
      peek: (_services, sessionId): Promise<readonly TurnNote[]> =>
        Promise.resolve(of(sessionId).map((n) => ({ id: n.id, body: n.body }))),
      delivered(_services, ids) {
        drop(ids);
        return Promise.resolve();
      },
    },
    waiting: () => notes,
  };
}
