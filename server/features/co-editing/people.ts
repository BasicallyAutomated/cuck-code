/**
 * The people on a shared copy (A4g.10; docs/architecture/co-editing.md § People): a person joins the same live copy
 * the agents edit, sees their claims and checks, and has a cursor the others see. A cursor is a pair of ANCHORS in
 * characters (the same `mapPosition` rule as a claim's ends), so every edit, a person's or an agent's, moves it and
 * a cursor never points at a line number that has since shifted. A person is present while they keep calling in
 * (`touch`); one who stops is dropped after `PRESENCE_TTL_MS`, cursor and all, without anyone leaving.
 */
import { mapPosition, type TextOp } from './text.ts';

export const PRESENCE_TTL_MS = 30_000;
/** Cursor colours are theme tokens picked by this slot (`--cc-color-chart-<slot + 1>`); a slot is the lowest free one. */
export const CURSOR_SLOTS = 6;

export interface PersonCursor {
  readonly anchor: number;
  readonly head: number;
}

export interface PersonRecord {
  readonly id: string;
  readonly name: string;
  readonly slot: number;
  readonly joinedAt: number;
  readonly lastSeenAt: number;
  readonly cursor: PersonCursor | null;
}

export class People {
  readonly #now: () => number;
  readonly #people = new Map<string, PersonRecord>();

  constructor(now: () => number) {
    this.#now = now;
  }

  has(id: string): boolean {
    return this.#people.has(id);
  }

  size(): number {
    return this.#people.size;
  }

  list(): readonly PersonRecord[] {
    return [...this.#people.values()].sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
  }

  /** Joins, or stays (the same call both ways); answers whether the person is new here. */
  join(id: string, name: string): boolean {
    const known = this.#people.get(id);
    if (known !== undefined) {
      this.#people.set(id, { ...known, name, lastSeenAt: this.#now() });
      return false;
    }
    const taken = new Set([...this.#people.values()].map((person) => person.slot));
    let slot = 0;
    while (taken.has(slot) && slot < CURSOR_SLOTS - 1) slot += 1;
    this.#people.set(id, { id, name, slot, joinedAt: this.#now(), lastSeenAt: this.#now(), cursor: null });
    return true;
  }

  leave(id: string): boolean {
    return this.#people.delete(id);
  }

  /** `cursor` is already in current coordinates (the caller rebased it); null leaves it where it is. */
  touch(id: string, cursor: PersonCursor | null): void {
    const person = this.#people.get(id);
    if (person === undefined) return;
    this.#people.set(id, { ...person, lastSeenAt: this.#now(), ...(cursor === null ? {} : { cursor }) });
  }

  /** Drops the people who stopped calling in; answers who. */
  expire(): readonly PersonRecord[] {
    const gone = [...this.#people.values()].filter((person) => this.#now() - person.lastSeenAt > PRESENCE_TTL_MS);
    for (const person of gone) this.#people.delete(person.id);
    return gone;
  }

  /** Every cursor after `op` by `author`: the author's own stays after its insert, anyone else's before it. */
  move(op: TextOp, author: string, length: number): void {
    for (const [id, person] of this.#people) {
      if (person.cursor === null) continue;
      const assoc = id === author ? 1 : -1;
      const at = (position: number): number => Math.min(mapPosition(position, op, assoc), length);
      this.#people.set(id, { ...person, cursor: { anchor: at(person.cursor.anchor), head: at(person.cursor.head) } });
    }
  }
}
