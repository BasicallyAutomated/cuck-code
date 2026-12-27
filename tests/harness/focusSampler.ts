/**
 * Focus sampler: records where `document.activeElement` is on EVERY animation frame while a flow runs
 * (open a drawer and choose, Escape, Back, a parked row remounting), so "focus never falls to <body>" is
 * checked on each frame the user could see — not just at the two moments a Playwright assertion looks.
 * A flow that drops focus for a few frames and then puts it back still fails: a screen reader has already
 * announced the page, and a keyboard user's next Tab starts over from the top.
 *
 * Usable two ways (like ./rafSampler.ts):
 *  - Vitest browser mode: `const sampler = createFocusSampler(); sampler.start(); … sampler.stop()`.
 *  - Playwright: `const sampler = await page.evaluateHandle(createFocusSampler, {})`; or, simpler, the
 *    `focus.neverOnBody(flow)` fixture (tests/e2e/fixtures.ts), which also reports the trail on failure.
 *
 * Frames are what a user perceives: focus that leaves an element and lands on the next one inside one
 * task (a blur/focus pair, React moving focus within a commit) never paints and is not counted.
 * The sampler lives in the document it was created in, so it only spans client-side navigation.
 *
 * SELF-CONTAINED on purpose (Playwright serializes the function source): no module-scope references,
 * literal defaults only.
 */

export interface FocusReport {
  /** Frames sampled (one more is taken at stop()). */
  readonly frames: number;
  /** Frames on which nothing but <body> (or nothing at all) had focus. */
  readonly onBody: number;
  /** Where focus was, in order, one entry per change (e.g. `button[New chat]`, `body`, `h1`). */
  readonly trail: readonly string[];
}

export interface FocusSampler {
  start(): void;
  /** Takes a last sample, stops, and reports every frame since start(). */
  stop(): FocusReport;
  readonly running: boolean;
}

export function createFocusSampler(): FocusSampler {
  const BODY = 'body';
  /** Like tests/e2e/chat/support.ts activeElement(): tag plus the accessible label or data-ui. */
  const describe = (): string => {
    const active = document.activeElement;
    if (!active || active === document.body || active === document.documentElement) return BODY;
    const label =
      active.getAttribute('aria-label') ??
      active.getAttribute('data-ui') ??
      active.textContent.replace(/\s+/g, ' ').trim().slice(0, 30);
    return `${active.tagName.toLowerCase()}${label ? `[${label}]` : ''}`;
  };

  let frames = 0;
  let onBody = 0;
  let trail: string[] = [];
  let handle: number | null = null;

  const sample = (): void => {
    const where = describe();
    frames += 1;
    if (where === BODY) onBody += 1;
    if (trail.at(-1) !== where) trail.push(where);
  };
  const tick = (): void => {
    sample();
    handle = requestAnimationFrame(tick);
  };

  return {
    get running() {
      return handle !== null;
    },
    start() {
      if (handle !== null) cancelAnimationFrame(handle);
      frames = 0;
      onBody = 0;
      trail = [];
      sample();
      handle = requestAnimationFrame(tick);
    },
    stop() {
      if (handle !== null) cancelAnimationFrame(handle);
      handle = null;
      sample();
      return { frames, onBody, trail: [...trail] };
    },
  };
}
