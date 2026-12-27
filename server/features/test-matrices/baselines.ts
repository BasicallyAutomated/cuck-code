/**
 * The last good version of every matrix cell (A4.5): one PNG per project, matrix name and cell, on the server's own
 * disk (`<projects root>/matrices/<projectId>/<matrix>/<cell>.png`, with the time it was taken beside it). It
 * survives a restart, unlike the runs themselves; a baseline is only ever replaced by a passing run or an accept.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface Baseline {
  readonly png: Buffer;
  readonly takenAt: string;
}

export interface BaselineStore {
  get(projectId: string, matrix: string, cell: string): Promise<Baseline | null>;
  put(projectId: string, matrix: string, cell: string, png: Buffer, takenAt: string): Promise<void>;
}

const SAFE = /^[A-Za-z0-9-]{1,80}$/;

/** A folder name for a matrix's name (any text): a short hash, so a name never becomes a path. */
export const matrixKey = (name: string): string =>
  createHash('sha256').update(name.trim().toLowerCase()).digest('hex').slice(0, 16);

export class FileBaselines implements BaselineStore {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  #file(projectId: string, matrix: string, cell: string): string {
    if (!SAFE.test(projectId) || !SAFE.test(cell)) throw new Error('not a baseline key');
    return path.join(this.#root, projectId, matrixKey(matrix), `${cell}.png`);
  }

  async get(projectId: string, matrix: string, cell: string): Promise<Baseline | null> {
    const file = this.#file(projectId, matrix, cell);
    try {
      const [png, info, takenAt] = await Promise.all([
        readFile(file),
        stat(file),
        readFile(`${file}.at`, 'utf8').catch(() => null),
      ]);
      return { png, takenAt: takenAt?.trim() ?? info.mtime.toISOString() };
    } catch {
      return null;
    }
  }

  async put(projectId: string, matrix: string, cell: string, png: Buffer, takenAt: string): Promise<void> {
    const file = this.#file(projectId, matrix, cell);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o750 });
    await writeFile(`${file}.tmp`, png);
    await rename(`${file}.tmp`, file);
    await writeFile(`${file}.at`, takenAt);
  }
}
