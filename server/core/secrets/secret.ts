/**
 * A secret in memory. It cannot be logged, serialised, spread or put in a prompt by accident: every way a value gets
 * stringified (`String()`, template literals, `JSON.stringify`, `util.inspect`, `console.log`) yields `[secret]`.
 * The only way to the plaintext is `reveal()`, which is called at exactly one kind of place: where the credential is
 * put on the wire to its own vendor (core/llm providers). A grep for `.reveal(` is the audit.
 */
import { inspect } from 'node:util';

export const REDACTED = '[secret]';

export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  /** The plaintext. Only for the call to the secret's own vendor; never log, store or send it elsewhere. */
  reveal(): string {
    return this.#value;
  }

  /** The last four characters, for "…4f2a" in a list (none when the secret is too short to show any safely). */
  get hint(): string {
    return this.#value.length >= 12 ? this.#value.slice(-4) : '';
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return REDACTED;
  }

  [Symbol.toPrimitive](): string {
    return REDACTED;
  }
}
