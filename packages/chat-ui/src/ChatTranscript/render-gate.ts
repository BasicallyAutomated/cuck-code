/**
 * RenderGate — holds back the STREAMING row's render updates while the user scrolls up through the timeline.
 *
 * Why: react-virtuoso compensates scrollTop for height changes it attributes to rows above the viewport while
 * the scroll direction is "up" (its upward-scroll fix). A reply that keeps growing while the user scrolls up
 * to re-read it is mistaken for such a change, and the compensation pushes the view down — against the
 * gesture, every frame. So while the follow flag is off and the user scrolls, a streaming row keeps showing
 * the render it had. The hold starts at the gesture itself (wheel, the first upward scroll event: Virtuoso's
 * own `isScrolling` arrives later than its direction tracking) and ends `RELEASE_DELAY_MS` after the last
 * scroll activity (Virtuoso resets its scroll direction 50 ms after the last scroll event), in the first frame
 * after that with no scroll activity of its own: a loaded engine can take longer than the delay to paint one
 * frame of a continuous gesture, and a release between two of its scroll events let the reply grow under it.
 * Finished rows are not held, except a row that finished DURING the hold: it keeps the render it showed until
 * the hold ends (its final render adds everything held back at once, the largest growth of all).
 *
 * Reads are deterministic for useSyncExternalStore: while held, a streaming key returns the same frozen
 * snapshot object (the one last shown), so store notifications during the hold re-render nothing.
 *
 * Generic over the host's render store (the app's markdown RenderStore: row keys to rendered messages): the kit only
 * needs to know which renders are still streaming.
 */

/** A render the gate can hold: it says whether it is still growing. */
export interface GatedRender {
  readonly streaming: boolean;
}

/** Where the gate reads the live renders from. */
export interface GatedRenderSource<K, V extends GatedRender> {
  get(key: K): V | undefined;
}

/** After Virtuoso's 50 ms direction reset, plus a margin. */
export const RELEASE_DELAY_MS = 60;
/** Scroll activity (events) keeps the hold for this long: the 50 ms reset + RELEASE_DELAY_MS. */
export const ACTIVITY_HOLD_MS = 110;

type Listener = () => void;

export class RenderGate<K = string, V extends GatedRender = GatedRender> {
  #held = false;
  /** Last snapshot returned for each streaming key while not held. */
  readonly #shown = new Map<K, V>();
  readonly #frozen = new Map<K, V>();
  readonly #listeners = new Set<Listener>();
  #releaseTimer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped by every hold (scrolling, activity): a release scheduled before it is void. */
  #generation = 0;

  get held(): boolean {
    return this.#held;
  }

  read(store: GatedRenderSource<K, V>, key: K): V | undefined {
    const live = store.get(key);
    if (live?.streaming !== true) {
      // A row that finished while held keeps its frozen render until the hold ends.
      const frozen = this.#held ? this.#frozen.get(key) : undefined;
      if (frozen !== undefined && live !== undefined) return frozen;
      this.#shown.delete(key);
      this.#frozen.delete(key);
      return live;
    }
    if (this.#held) {
      let frozen = this.#frozen.get(key);
      if (!frozen) {
        frozen = this.#shown.get(key) ?? live;
        this.#frozen.set(key, frozen);
      }
      return frozen;
    }
    this.#frozen.delete(key);
    this.#shown.set(key, live);
    return live;
  }

  /** Virtuoso's `isScrolling`: hold while true; release RELEASE_DELAY_MS after it turns false. */
  setScrolling(scrolling: boolean): void {
    if (scrolling) {
      clearTimeout(this.#releaseTimer);
      this.#releaseTimer = undefined;
      this.#generation++;
      this.#held = true;
      return;
    }
    if (this.#held) this.#releaseLater(RELEASE_DELAY_MS);
  }

  /** User scroll activity (a wheel or upward scroll event): hold now, release ACTIVITY_HOLD_MS after the last. */
  activity(): void {
    this.#held = true;
    this.#releaseLater(ACTIVITY_HOLD_MS);
  }

  #releaseLater(delay: number): void {
    clearTimeout(this.#releaseTimer);
    const generation = ++this.#generation;
    this.#releaseTimer = setTimeout(() => {
      this.#releaseTimer = undefined;
      // In the next frame, unless that frame's scroll events (dispatched before its animation callbacks) held
      // again: then the release they scheduled is the one that counts.
      requestAnimationFrame(() => {
        if (generation === this.#generation) this.release();
      });
    }, delay);
  }

  release(): void {
    clearTimeout(this.#releaseTimer);
    this.#releaseTimer = undefined;
    this.#generation++;
    if (!this.#held) return;
    this.#held = false;
    this.#frozen.clear();
    for (const listener of [...this.#listeners]) listener();
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  dispose(): void {
    clearTimeout(this.#releaseTimer);
    this.#listeners.clear();
    this.#frozen.clear();
    this.#shown.clear();
  }
}
