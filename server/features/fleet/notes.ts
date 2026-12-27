/**
 * Machine notes (ledger A3.25): people and agents leave notes on a machine — its quirks, its rules ("the owner's PC:
 * their apps always win"), what it can and cannot run, how to reach it. A note keeps who wrote it and when, says when
 * an agent wrote it, and every edit keeps the text before it (fleet_machine_note_revisions, migration 0004). The board
 * shows them, `get_fleet_resources` returns them, and a placement hands them to the agent placing work there
 * (./placement.ts `machineNotes`).
 *
 * Held in memory as well as in the tables, so the board and the tool read them without a query; every write goes to
 * the tables first and only then to memory.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import { HttpError } from '../../core/errors.ts';

export const MAX_NOTE_LENGTH = 2000;
/** Notes a machine keeps at once (a long list stops being read). */
export const MAX_NOTES_PER_MACHINE = 40;

export interface NoteAuthor {
  readonly id: string;
  /** A name a person reads ("Ana", "agent of Ana's session"). */
  readonly name: string;
  /** An agent wrote it: the board and other agents are told. */
  readonly ai: boolean;
}

export interface MachineNote {
  readonly id: string;
  readonly machineId: string;
  readonly body: string;
  readonly author: NoteAuthor;
  readonly createdAt: Date;
  /** 1 until it is edited. */
  readonly revision: number;
  readonly updatedAt: Date;
  readonly updatedBy: NoteAuthor;
}

export interface NoteRevision {
  readonly revision: number;
  readonly body: string;
  readonly editedBy: NoteAuthor;
  readonly editedAt: Date;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type FleetNotesTables = {
  fleet_machine_notes: {
    id: string;
    machine_id: string;
    body: string;
    author_id: string;
    author_name: string;
    ai_written: boolean;
    created_at: Date;
    revision: number;
    updated_at: Date;
    updated_by: string;
    updated_by_name: string;
    updated_ai: boolean;
    removed_at: Date | null;
  };
  fleet_machine_note_revisions: {
    note_id: string;
    revision: number;
    body: string;
    edited_by: string;
    edited_by_name: string;
    ai_written: boolean;
    edited_at: Date;
  };
};

export type FleetNotesDb = Kysely<FleetNotesTables>;

/** The proof's switch: without history (its mutant) an edit overwrites the text and nothing keeps the old one. */
export interface NoteRules {
  readonly keepHistory: boolean;
}

export const NOTE_RULES: NoteRules = { keepHistory: true };

/** The text a note may hold: trimmed, not empty, at most MAX_NOTE_LENGTH characters. */
export function noteProblem(body: string): string | null {
  const text = body.trim();
  if (text.length === 0) return 'A note needs some text.';
  if (text.length > MAX_NOTE_LENGTH) return `A note holds at most ${String(MAX_NOTE_LENGTH)} characters.`;
  return null;
}

const toNote = (row: FleetNotesTables['fleet_machine_notes']): MachineNote => ({
  id: row.id,
  machineId: row.machine_id,
  body: row.body,
  author: { id: row.author_id, name: row.author_name, ai: row.ai_written },
  createdAt: new Date(row.created_at),
  revision: row.revision,
  updatedAt: new Date(row.updated_at),
  updatedBy: { id: row.updated_by, name: row.updated_by_name, ai: row.updated_ai },
});

/**
 * Machines whose notes are kept elsewhere (P.23, L.20): an AutoHUB agent's are the hub's device notes, read through
 * the link (server/features/machines/hub-agents.ts). `notesOf` answers undefined for every other machine.
 */
export interface ExternalNotes {
  notesOf(machineId: string): readonly MachineNote[] | undefined;
}

export class FleetNotes {
  readonly #db: FleetNotesDb | null;
  readonly #now: () => Date;
  readonly #rules: NoteRules;
  readonly #onChange: () => void;
  /** Live notes by machine, oldest first. */
  readonly #byMachine = new Map<string, MachineNote[]>();
  /** Without a database (tests of the scheduler), the history lives here. */
  readonly #memoryHistory = new Map<string, NoteRevision[]>();
  #external: ExternalNotes | null = null;

  constructor(options: {
    readonly db: FleetNotesDb | null;
    readonly now: () => Date;
    readonly rules?: NoteRules;
    readonly onChange?: () => void;
  }) {
    this.#db = options.db;
    this.#now = options.now;
    this.#rules = options.rules ?? NOTE_RULES;
    this.#onChange = options.onChange ?? (() => undefined);
  }

  async load(): Promise<void> {
    if (this.#db === null) return;
    const rows = await this.#db
      .selectFrom('fleet_machine_notes')
      .selectAll()
      .where('removed_at', 'is', null)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    this.#byMachine.clear();
    for (const row of rows) this.#list(row.machine_id).push(toNote(row));
  }

  /** P.23: machines whose notes another store keeps (an AutoHUB agent's); null: every machine keeps its own. */
  setExternal(source: ExternalNotes | null): void {
    this.#external = source;
    this.#onChange();
  }

  /** The machine's notes, oldest first (an AutoHUB agent's from the hub). */
  list(machineId: string): readonly MachineNote[] {
    return this.#external?.notesOf(machineId) ?? this.#byMachine.get(machineId) ?? [];
  }

  /** Notes of a machine kept elsewhere are changed there (AutoHUB's device page), never here. */
  #ownStore(machineId: string): void {
    if (this.#external?.notesOf(machineId) !== undefined)
      throw new HttpError('conflict', 'AutoHUB keeps this machine’s notes: add or edit them on its device page there.');
  }

  async add(machineId: string, body: string, author: NoteAuthor): Promise<MachineNote> {
    this.#ownStore(machineId);
    const problem = noteProblem(body);
    if (problem !== null) throw new HttpError('validation', problem);
    if (this.list(machineId).length >= MAX_NOTES_PER_MACHINE)
      throw new HttpError('conflict', `A machine keeps at most ${String(MAX_NOTES_PER_MACHINE)} notes; edit one.`);
    const now = this.#now();
    const note: MachineNote = {
      id: randomUUID(),
      machineId,
      body: body.trim(),
      author,
      createdAt: now,
      revision: 1,
      updatedAt: now,
      updatedBy: author,
    };
    if (this.#db !== null) {
      const db = this.#db;
      await db.transaction().execute(async (trx) => {
        await trx
          .insertInto('fleet_machine_notes')
          .values({
            id: note.id,
            machine_id: machineId,
            body: note.body,
            author_id: author.id,
            author_name: author.name,
            ai_written: author.ai,
            created_at: now,
            revision: 1,
            updated_at: now,
            updated_by: author.id,
            updated_by_name: author.name,
            updated_ai: author.ai,
            removed_at: null,
          })
          .execute();
        await trx
          .insertInto('fleet_machine_note_revisions')
          .values(revisionRow(note.id, 1, note.body, author, now))
          .execute();
      });
    } else {
      this.#memoryHistory.set(note.id, [{ revision: 1, body: note.body, editedBy: author, editedAt: now }]);
    }
    this.#list(machineId).push(note);
    this.#onChange();
    return note;
  }

  /**
   * Replaces the text. The text before stays in the history. `expectedRevision` (the revision the editor read)
   * refuses an edit made on top of someone else's.
   */
  async edit(
    machineId: string,
    noteId: string,
    body: string,
    by: NoteAuthor,
    expectedRevision?: number,
  ): Promise<MachineNote> {
    this.#ownStore(machineId);
    const problem = noteProblem(body);
    if (problem !== null) throw new HttpError('validation', problem);
    const notes = this.#list(machineId);
    const index = notes.findIndex((note) => note.id === noteId);
    const before = notes[index];
    if (before === undefined) throw new HttpError('not_found', 'No such note on that machine.');
    if (expectedRevision !== undefined && expectedRevision !== before.revision)
      throw new HttpError('conflict', 'Someone edited that note since you read it; read it again.');
    const now = this.#now();
    const revision = this.#rules.keepHistory ? before.revision + 1 : before.revision;
    const next: MachineNote = { ...before, body: body.trim(), revision, updatedAt: now, updatedBy: by };
    if (this.#db !== null) {
      const db = this.#db;
      await db.transaction().execute(async (trx) => {
        const updated = await trx
          .updateTable('fleet_machine_notes')
          .set({
            body: next.body,
            revision,
            updated_at: now,
            updated_by: by.id,
            updated_by_name: by.name,
            updated_ai: by.ai,
          })
          .where('id', '=', noteId)
          .where('revision', '=', before.revision)
          .returning('id')
          .executeTakeFirst();
        if (updated === undefined) throw new HttpError('conflict', 'Someone edited that note since you read it.');
        if (this.#rules.keepHistory) {
          await trx
            .insertInto('fleet_machine_note_revisions')
            .values(revisionRow(noteId, revision, next.body, by, now))
            .execute();
        } else {
          // The mutant: the one revision row is overwritten, so the old text is gone.
          await trx
            .updateTable('fleet_machine_note_revisions')
            .set({ body: next.body, edited_by: by.id, edited_by_name: by.name, ai_written: by.ai, edited_at: now })
            .where('note_id', '=', noteId)
            .execute();
        }
      });
    } else {
      const history = this.#memoryHistory.get(noteId) ?? [];
      const entry = { revision, body: next.body, editedBy: by, editedAt: now };
      this.#memoryHistory.set(noteId, this.#rules.keepHistory ? [...history, entry] : [entry]);
    }
    notes[index] = next;
    this.#onChange();
    return next;
  }

  /** Takes a note off the machine (its history stays in the table). */
  async remove(machineId: string, noteId: string): Promise<void> {
    this.#ownStore(machineId);
    const notes = this.#list(machineId);
    const index = notes.findIndex((note) => note.id === noteId);
    if (index < 0) throw new HttpError('not_found', 'No such note on that machine.');
    if (this.#db !== null) {
      await this.#db
        .updateTable('fleet_machine_notes')
        .set({ removed_at: this.#now() })
        .where('id', '=', noteId)
        .execute();
    }
    notes.splice(index, 1);
    this.#onChange();
  }

  /** Every text the note has had, newest first. */
  async history(machineId: string, noteId: string): Promise<readonly NoteRevision[]> {
    const external = this.#external?.notesOf(machineId)?.find((note) => note.id === noteId);
    if (external !== undefined)
      return [{ revision: 1, body: external.body, editedBy: external.updatedBy, editedAt: external.updatedAt }];
    if (!this.list(machineId).some((note) => note.id === noteId))
      throw new HttpError('not_found', 'No such note on that machine.');
    if (this.#db === null) return [...(this.#memoryHistory.get(noteId) ?? [])].reverse();
    const rows = await this.#db
      .selectFrom('fleet_machine_note_revisions')
      .selectAll()
      .where('note_id', '=', noteId)
      .orderBy('revision', 'desc')
      .execute();
    return rows.map((row) => ({
      revision: row.revision,
      body: row.body,
      editedBy: { id: row.edited_by, name: row.edited_by_name, ai: row.ai_written },
      editedAt: new Date(row.edited_at),
    }));
  }

  #list(machineId: string): MachineNote[] {
    let notes = this.#byMachine.get(machineId);
    if (notes === undefined) {
      notes = [];
      this.#byMachine.set(machineId, notes);
    }
    return notes;
  }
}

function revisionRow(
  noteId: string,
  revision: number,
  body: string,
  by: NoteAuthor,
  at: Date,
): FleetNotesTables['fleet_machine_note_revisions'] {
  return {
    note_id: noteId,
    revision,
    body,
    edited_by: by.id,
    edited_by_name: by.name,
    ai_written: by.ai,
    edited_at: at,
  };
}

/** The notes as one block an agent reads before placing work on the machine (A3.25: handed to every placer). */
export function notesBriefing(label: string, notes: readonly MachineNote[]): string | null {
  if (notes.length === 0) return null;
  const lines = notes.map(
    (note) =>
      `- ${note.body} (${note.updatedBy.ai ? 'AI-written, ' : ''}${note.updatedBy.name}, ${note.updatedAt.toISOString().slice(0, 10)})`,
  );
  return [`Notes on ${label}, left by the people and agents who use it:`, ...lines].join('\n');
}
