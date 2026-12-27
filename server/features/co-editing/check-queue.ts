/**
 * The checks of one shared copy, one run at a time (A4g.9): every applied edit queues its revision; a run takes
 * whatever is queued when it starts and checks the text as it is then, so a burst of edits is answered by one run
 * that `covers` all of them, and no revision is left without a result.
 */
import type { CoEditCheckPort, CoEditCheckResult } from './checks.ts';

export interface CheckQueueHooks {
  readonly path: string;
  /** The text's revision and every shared copy of the project, as they are when a run starts. */
  readonly current: () => { readonly revision: number; readonly overlay: ReadonlyMap<string, string> };
  /** A run finished; `author` made the last edit it covers. */
  readonly done: (result: CoEditCheckResult, author: string | null) => void;
}

export class CheckQueue {
  readonly #port: CoEditCheckPort;
  readonly #hooks: CheckQueueHooks;
  #queued: { readonly revision: number; readonly author: string }[] = [];
  #running = false;
  #chain: Promise<void> = Promise.resolve();

  constructor(port: CoEditCheckPort, hooks: CheckQueueHooks) {
    this.#port = port;
    this.#hooks = hooks;
  }

  queue(revision: number, author: string): void {
    this.#queued.push({ revision, author });
    this.#chain = this.#chain.then(() => this.#runQueued());
  }

  async #runQueued(): Promise<void> {
    if (this.#queued.length === 0) return;
    const batch = this.#queued;
    this.#queued = [];
    this.#running = true;
    const { revision, overlay } = this.#hooks.current();
    const path = this.#hooks.path;
    const result = await this.#port.run({ path, revision, overlay }).catch((error: unknown) => ({
      path,
      revision,
      typecheck: {
        status: 'error' as const,
        output: error instanceof Error ? error.message : String(error),
        durationMs: 0,
      },
      tests: { status: 'error' as const, output: '', durationMs: 0, files: null },
    }));
    this.#running = false;
    this.#hooks.done({ ...result, covers: batch.map((entry) => entry.revision) }, batch.at(-1)?.author ?? null);
  }

  busy(): boolean {
    return this.#running || this.#queued.length > 0;
  }

  /** Resolves once every queued revision has its result. */
  settled(): Promise<void> {
    return this.#chain;
  }
}
