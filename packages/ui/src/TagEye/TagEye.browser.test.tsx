/**
 * TagEye in a real engine (jsdom has no cascade, transitions or SVG geometry):
 *  - at rest it is the logo's geometry; watching, the `<` is a lid over the iris and the `>` a flat line under it,
 *    in the same inks (the line ink and the red thread) in light and dark: the colours never invert;
 *  - the change is a morph (transitions on the strokes and the pupil's reach), both ways, and a mark that first
 *    renders watching opens from the logo (@starting-style); at rest the pupil's look is paused;
 *  - reduced motion: the states swap at once (no transitions) and the pupil holds still, centred.
 * Geometry is read in the mark's own 24-unit drawing.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { TagEye } from './TagEye.tsx';

const root = document.documentElement;

afterEach(async () => {
  root.removeAttribute('data-reduced-motion');
  root.removeAttribute('data-theme');
  await cleanup();
});

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function svg(): SVGSVGElement {
  const found = document.querySelector<SVGSVGElement>('svg[data-ui="tag-eye"]');
  if (found === null) throw new Error('no tag eye');
  return found;
}

const strokes = (selector: string): SVGPathElement[] => [
  ...svg().querySelectorAll<SVGPathElement>(`path:nth-of-type(${selector})`),
];
const upper = (): SVGPathElement[] => [...strokes('1'), ...strokes('2')];
const lower = (): SVGPathElement[] => [...strokes('3'), ...strokes('4')];
const iris = (): SVGCircleElement => {
  const found = svg().querySelector('circle');
  if (found === null) throw new Error('no iris');
  return found;
};

/** A point of the element's own drawing, where it is painted (its CSS transforms applied), in the mark's units. */
function painted(element: SVGGraphicsElement, x: number, y: number): DOMPoint {
  const own = element.getScreenCTM();
  const frame = svg().getScreenCTM();
  if (own === null || frame === null) throw new Error('not rendered');
  return new DOMPoint(x, y).matrixTransform(frame.inverse().multiply(own));
}

/**
 * The union of the strokes' painted segments (their ends, transforms applied), in the mark's units. Not
 * getBoundingClientRect: on a turned stroke that is the bounds of its turned bounding square, not of the line.
 */
function box(paths: readonly SVGPathElement[]): Box {
  const points = paths.flatMap((path) => {
    const length = path.getTotalLength();
    return [path.getPointAtLength(0), path.getPointAtLength(length)].map((point) => painted(path, point.x, point.y));
  });
  return {
    left: Math.min(...points.map((point) => point.x)),
    top: Math.min(...points.map((point) => point.y)),
    right: Math.max(...points.map((point) => point.x)),
    bottom: Math.max(...points.map((point) => point.y)),
  };
}

/** Where the pupil's centre is painted, in the mark's units. */
const pupil = (): DOMPoint => painted(iris(), 12, 12);

function expectPoint(actual: DOMPoint, x: number, y: number): void {
  expect(Math.abs(actual.x - x), `x: ${String(actual.x)}`).toBeLessThan(0.2);
  expect(Math.abs(actual.y - y), `y: ${String(actual.y)}`).toBeLessThan(0.2);
}

function expectBox(actual: Box, expected: Box): void {
  for (const side of ['left', 'top', 'right', 'bottom'] as const) {
    expect(Math.abs(actual[side] - expected[side]), `${side}: ${String(actual[side])}`).toBeLessThan(0.2);
  }
}

/** The logo (brand/assets/logo.svg): the tags at x 2.5–8 and 16–21.5, y 6.5–17.5; the iris at the centre. */
function expectLogo(): void {
  expectBox(box(upper()), { left: 2.5, top: 6.5, right: 8, bottom: 17.5 });
  expectBox(box(lower()), { left: 16, top: 6.5, right: 21.5, bottom: 17.5 });
  expectPoint(pupil(), 12, 12);
}

/** The eye: a lid (apex 12, 6.6; 130°) over the pupil, a flat line (y 17.35) under it. */
function expectEye(): void {
  expectBox(box(upper()), { left: 4.95, top: 6.6, right: 19.05, bottom: 9.89 });
  expectBox(box(lower()), { left: 4.22, top: 17.35, right: 19.78, bottom: 17.35 });
}

/** A colour as the engine resolves it (a token, or a computed fill/stroke). */
function resolve(value: string): string {
  const probe = document.createElement('div');
  probe.style.color = value;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

function expectLogoInks(): void {
  const fg = resolve('var(--cc-color-fg)');
  for (const stroke of [...upper(), ...lower()]) expect(resolve(getComputedStyle(stroke).stroke)).toBe(fg);
  expect(resolve(getComputedStyle(iris()).fill)).toBe(resolve('var(--cc-color-motif)'));
}

const running = (element: Element): Animation[] =>
  element.getAnimations().filter((animation) => animation.playState === 'running');

async function settle(): Promise<void> {
  const animations = [...upper(), ...lower(), iris()].flatMap((element) =>
    element.getAnimations().filter((animation) => animation instanceof CSSTransition),
  );
  await Promise.all(animations.map((animation) => animation.finished));
}

describe('TagEye', () => {
  it('is the logo at rest and the eye while watching, in the logo inks both ways, in light and dark', async () => {
    root.setAttribute('data-reduced-motion', 'true');
    const screen = await render(<TagEye size="lg" />);
    for (const theme of ['light', 'dark']) {
      root.setAttribute('data-theme', theme);
      await screen.rerender(<TagEye size="lg" />);
      expectLogo();
      expectLogoInks();
      await screen.rerender(<TagEye size="lg" watching />);
      expectEye();
      expectLogoInks();
    }
  });

  it('morphs into the eye and back (transitions both ways), the pupil looking only while it watches', async () => {
    const screen = await render(<TagEye size="lg" />);
    expectLogo();
    expect(running(iris())).toEqual([]);
    await screen.rerender(<TagEye size="lg" watching />);
    // The tags turn and travel now; the pupil's reach eases in and its look runs.
    for (const stroke of [...upper(), ...lower()]) expect(running(stroke).length).toBeGreaterThan(0);
    expect(running(iris()).some((animation) => animation instanceof CSSAnimation)).toBe(true);
    await settle();
    expectEye();
    await screen.rerender(<TagEye size="lg" />);
    for (const stroke of [...upper(), ...lower()]) expect(running(stroke).length).toBeGreaterThan(0);
    await settle();
    expectLogo();
    // Back home: the look is paused (nothing per frame at rest), the pupil centred.
    expect(running(iris()).filter((animation) => animation instanceof CSSAnimation)).toEqual([]);
  });

  it('opens from the logo when it first renders watching (a reply that starts streaming)', async () => {
    await render(<TagEye size="lg" watching />);
    for (const stroke of [...upper(), ...lower()]) expect(running(stroke).length).toBeGreaterThan(0);
    await settle();
    expectEye();
  });

  it('under reduced motion swaps at once and holds the pupil still, centred', async () => {
    root.setAttribute('data-reduced-motion', 'true');
    const screen = await render(<TagEye size="lg" />);
    await screen.rerender(<TagEye size="lg" watching />);
    for (const element of [...upper(), ...lower(), iris()]) expect(running(element)).toEqual([]);
    expect(getComputedStyle(iris()).animationName).toBe('none');
    expectEye();
    // The pupil sits a little lower, between the lid and the line, and looks nowhere.
    expectPoint(pupil(), 12, 12.45);
    await screen.rerender(<TagEye size="lg" />);
    for (const element of [...upper(), ...lower(), iris()]) expect(running(element)).toEqual([]);
    expectLogo();
  });
});
