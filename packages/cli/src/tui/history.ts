/**
 * Prompt history (↑/↓ in the prompt), newest first, kept between runs in the state folder (0600; prompts only,
 * never replies). Slash commands are kept too; consecutive duplicates are not.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_ENTRIES = 200;

export class PromptHistory {
  #entries: string[];
  readonly #file: string | null;

  constructor(entries: readonly string[] = [], file: string | null = null) {
    this.#entries = [...entries];
    this.#file = file;
  }

  static async load(file: string): Promise<PromptHistory> {
    try {
      const value: unknown = JSON.parse(await readFile(file, 'utf8'));
      const entries = Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
      return new PromptHistory(entries.slice(0, MAX_ENTRIES), file);
    } catch {
      return new PromptHistory([], file);
    }
  }

  get entries(): readonly string[] {
    return this.#entries;
  }

  async add(entry: string): Promise<void> {
    if (entry.trim() === '' || this.#entries[0] === entry) return;
    this.#entries = [entry, ...this.#entries].slice(0, MAX_ENTRIES);
    if (this.#file === null) return;
    try {
      await mkdir(path.dirname(this.#file), { recursive: true, mode: 0o700 });
      await writeFile(this.#file, JSON.stringify(this.#entries), { mode: 0o600 });
    } catch {
      // History is a convenience: a read-only state folder must not break the session.
    }
  }
}
