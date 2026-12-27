/**
 * Chart geometry with no DOM: the value scale (round tick steps from zero) and the smooth line through a series.
 * Coordinates are in a 0–100 box (y down), drawn in an SVG that stretches to its container.
 */

/** Tick count above zero on a value axis. */
export const TICK_COUNT = 4;

const STEP_MULTIPLIERS = [1, 2, 2.5, 5, 10] as const;

/** Evenly spaced ticks from 0 up to a round maximum that covers `max` (0, 25, 50, 75, 100). */
export function valueTicks(max: number): readonly number[] {
  if (!(max > 0) || !Number.isFinite(max)) return Array.from({ length: TICK_COUNT + 1 }, (_, i) => i);
  const rough = max / TICK_COUNT;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = (STEP_MULTIPLIERS.find((m) => m * magnitude >= rough) ?? 10) * magnitude;
  return Array.from({ length: TICK_COUNT + 1 }, (_, i) => i * step);
}

/** Position of a value on a 0–100 axis whose top tick is `top` (y grows downwards, so 100 is zero). */
export function yOf(value: number, top: number): number {
  return top > 0 ? 100 - (Math.max(0, value) / top) * 100 : 100;
}

/** Horizontal position of point i of n, edge to edge. */
export function xOf(index: number, count: number): number {
  return count <= 1 ? 50 : (index / (count - 1)) * 100;
}

type Point = readonly [x: number, y: number];

const fmt = (n: number): string => String(Math.round(n * 100) / 100);

/** SVG path commands (absolute). */
const CMD = { move: 'M', curve: 'C', line: 'L', close: 'Z' } as const;

/** Closes a line into an area down to the baseline (y = 100), between the first and last x. */
export function areaPath(line: string, firstX: number, lastX: number): string {
  return `${line}${CMD.line}${fmt(lastX)},100${CMD.line}${fmt(firstX)},100${CMD.close}`;
}

/**
 * A monotone cubic curve through the points (Fritsch–Carlson): smooth like a drawn line, but it never overshoots
 * between two points, so a curve never dips below zero or peaks above the data.
 */
export function smoothPath(points: readonly Point[]): string {
  const n = points.length;
  if (n === 0) return '';
  const [first] = points;
  if (first === undefined) return '';
  if (n === 1) return `${CMD.move}${fmt(first[0])},${fmt(first[1])}`;
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i] ?? first;
    const [x1, y1] = points[i + 1] ?? first;
    slopes.push(x1 === x0 ? 0 : (y1 - y0) / (x1 - x0));
  }
  const tangents: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) tangents.push(slopes[0] ?? 0);
    else if (i === n - 1) tangents.push(slopes[n - 2] ?? 0);
    else {
      const a = slopes[i - 1] ?? 0;
      const b = slopes[i] ?? 0;
      // Harmonic mean of the neighbouring slopes (points are evenly spaced); flat at a peak or a valley.
      tangents.push(a * b <= 0 ? 0 : (2 * a * b) / (a + b));
    }
  }
  let d = `${CMD.move}${fmt(first[0])},${fmt(first[1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i] ?? first;
    const [x1, y1] = points[i + 1] ?? first;
    const h = (x1 - x0) / 3;
    const t0 = tangents[i] ?? 0;
    const t1 = tangents[i + 1] ?? 0;
    d += `${CMD.curve}${fmt(x0 + h)},${fmt(y0 + h * t0)},${fmt(x1 - h)},${fmt(y1 - h * t1)},${fmt(x1)},${fmt(y1)}`;
  }
  return d;
}

/** Indices of at most `max` evenly spread category labels, always including the first and the last. */
export function labelIndices(count: number, max: number): readonly number[] {
  if (count <= max) return Array.from({ length: count }, (_, i) => i);
  const out = new Set<number>();
  for (let i = 0; i < max; i++) out.add(Math.round((i * (count - 1)) / (max - 1)));
  return [...out];
}
