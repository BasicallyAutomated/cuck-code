import type { BestOfNRun, BestOfNStore } from './types.ts';

/** Runs kept for one process (the tests, local mode until its table lands); every write is a compare-and-swap. */
export class MemoryBestOfNStore implements BestOfNStore {
  readonly #runs = new Map<string, BestOfNRun>();

  insert(run: BestOfNRun): Promise<void> {
    if (this.#runs.has(run.id)) return Promise.reject(new Error(`run ${run.id} exists`));
    this.#runs.set(run.id, run);
    return Promise.resolve();
  }

  get(runId: string): Promise<BestOfNRun | null> {
    return Promise.resolve(this.#runs.get(runId) ?? null);
  }

  listByProject(projectId: string): Promise<readonly BestOfNRun[]> {
    return Promise.resolve(
      [...this.#runs.values()].filter((run) => run.projectId === projectId).sort((a, b) => a.createdAt - b.createdAt),
    );
  }

  replace(run: BestOfNRun, expected: number): Promise<boolean> {
    if (this.#runs.get(run.id)?.version !== expected) return Promise.resolve(false);
    this.#runs.set(run.id, { ...run, version: expected + 1 });
    return Promise.resolve(true);
  }
}
