/**
 * The reasons a session gave for writing outside its project folder (A1.22). `declare_outside_write` records one
 * (a path and why); the gate (./gate.ts) lets a write outside through only when the person holds the permission AND a
 * declaration covers the path (the path itself, or a folder above it). One instance per session: a declaration never
 * reaches another session's writes.
 */
import { isWithin, normalizeAbsolute, toHostAbsolute, type HostPaths } from './paths.ts';

export interface OutsideWriteDeclaration {
  /** Normalized absolute host path; it covers itself and everything under it. */
  readonly path: string;
  readonly reason: string;
  readonly at: string;
}

export const REASON_MIN = 8;
export const REASON_MAX = 400;

export class OutsideWriteDeclarations {
  readonly #paths: HostPaths;
  readonly #items: OutsideWriteDeclaration[] = [];

  constructor(paths: HostPaths) {
    this.#paths = paths;
  }

  /** Records a reason for `path` (relative to the host root, or absolute). Throws for an empty or overlong reason. */
  declare(path: string, reason: string, at: Date): OutsideWriteDeclaration {
    const text = reason.trim();
    if (text.length < REASON_MIN || text.length > REASON_MAX) {
      throw new Error(`a reason is ${String(REASON_MIN)} to ${String(REASON_MAX)} characters`);
    }
    const item = { path: toHostAbsolute(this.#paths, path), reason: text, at: at.toISOString() };
    this.#items.push(item);
    return item;
  }

  /** The newest declaration covering `absolute` (a normalized absolute host path), or null. */
  covering(absolute: string): OutsideWriteDeclaration | null {
    const windows = this.#paths.windows ?? false;
    const target = normalizeAbsolute(absolute, windows);
    for (let i = this.#items.length - 1; i >= 0; i--) {
      const item = this.#items[i];
      if (item !== undefined && isWithin(item.path, target, windows)) return item;
    }
    return null;
  }

  list(): readonly OutsideWriteDeclaration[] {
    return [...this.#items];
  }
}
