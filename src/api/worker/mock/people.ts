/**
 * The mock's table of people: everyone a conversation can be started with. Seeded with the people of the mock
 * universe (src/mocks/people.mock.ts) and messenger mode's (src/mocks/messaging.mock.ts); a fragment that serves more
 * people (the directory) adds its own when it is created, so starting a conversation with anyone it lists works, and
 * removing that fragment removes them with it.
 */
import type { Id, Person } from '../../contract/index.ts';

export class PeopleTable {
  readonly #byId = new Map<Id, Person>();

  constructor(people: readonly Person[] = []) {
    this.add(people);
  }

  /** Adds people (an id already known keeps its first entry). */
  add(people: readonly Person[]): void {
    for (const person of people) {
      if (this.#byId.has(person.id)) continue;
      const { id, kind, displayName, avatarUrl, presence } = person;
      this.#byId.set(id, { id, kind, displayName, avatarUrl, presence });
    }
  }

  get(id: Id): Person | undefined {
    return this.#byId.get(id);
  }

  /** Everyone A → Z by name (then id). */
  all(): Person[] {
    return [...this.#byId.values()].sort(
      (a, b) =>
        a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1),
    );
  }
}
