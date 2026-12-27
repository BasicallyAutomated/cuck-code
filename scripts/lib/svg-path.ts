/**
 * SVG path data → geometry, for `pnpm check:icons`: a strict parser for the full path grammar (absolute and relative
 * commands, shorthand curves, arcs, compact numbers such as `.5.5` and `1-2`) and a sampler that walks every segment,
 * so the keyline check sees the real curve (an arc's bulge, a Bézier's extreme), not just its endpoints.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface ParsedPath {
  /** Every number as written, for the "two decimals at most" rule. */
  readonly numbers: readonly string[];
  /** Points along the drawn geometry (endpoints plus samples inside each curve). */
  readonly points: readonly Point[];
}

export class PathSyntaxError extends Error {}

const ARITY: Readonly<Record<string, number>> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const SAMPLES = 24;

/** Splits path data into commands and their argument strings (arc flags may be written without separators). */
function tokenize(d: string): { command: string; args: string[] }[] {
  const out: { command: string; args: string[] }[] = [];
  let rest = d.trim();
  let current: { command: string; args: string[] } | undefined;
  while (rest.length > 0) {
    rest = rest.replace(/^[\s,]+/, '');
    if (rest.length === 0) break;
    const head = rest.charAt(0);
    if (/[a-zA-Z]/.test(head)) {
      if (!(head.toLowerCase() in ARITY)) throw new PathSyntaxError(`unknown command '${head}'`);
      current = { command: head, args: [] };
      out.push(current);
      rest = rest.slice(1);
      continue;
    }
    if (!current) throw new PathSyntaxError('path data must start with a command');
    // Arc flags (the 4th and 5th argument of each arc) are single digits that may run together: `a1 1 0 011 1`.
    const arcIndex = current.command.toLowerCase() === 'a' ? current.args.length % 7 : -1;
    if (arcIndex === 3 || arcIndex === 4) {
      const flag = /^[01]/.exec(rest);
      if (!flag) throw new PathSyntaxError(`arc flag must be 0 or 1 near '${rest.slice(0, 12)}'`);
      current.args.push(flag[0]);
      rest = rest.slice(1);
      continue;
    }
    const match = NUMBER_RE.exec(rest);
    if (!match) throw new PathSyntaxError(`unexpected '${rest.slice(0, 12)}'`);
    current.args.push(match[0]);
    rest = rest.slice(match[0].length);
  }
  return out;
}

function arcPoints(from: Point, args: readonly number[], to: Point): Point[] {
  // SVG 1.1 implementation notes F.6.5: endpoint → centre parameterisation.
  let [rx, ry] = [Math.abs(args[0] ?? 0), Math.abs(args[1] ?? 0)];
  const phi = ((args[2] ?? 0) * Math.PI) / 180;
  const [large, sweep] = [args[3] === 1, args[4] === 1];
  if (rx === 0 || ry === 0 || (from.x === to.x && from.y === to.y)) return [to];
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from.x - to.x) / 2;
  const dy = (from.y - to.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const coef = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cx1 = (coef * rx * y1) / ry;
  const cy1 = (-coef * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (from.x + to.x) / 2;
  const cy = sin * cx1 + cos * cy1 + (from.y + to.y) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number): number => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const points: Point[] = [];
  for (let i = 1; i < SAMPLES; i++) {
    const t = theta + (delta * i) / SAMPLES;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    points.push({ x: cos * ex - sin * ey + cx, y: sin * ex + cos * ey + cy });
  }
  // The endpoint exactly, without the float noise of the parameterisation.
  points.push(to);
  return points;
}

/** Samples a quadratic (three points) or cubic (four points) Bézier with de Casteljau's construction. */
function bezier(points: readonly Point[]): Point[] {
  const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const out: Point[] = [];
  for (let i = 1; i <= SAMPLES; i++) {
    const t = i / SAMPLES;
    let layer: readonly Point[] = points;
    while (layer.length > 1) layer = layer.slice(1).map((b, j) => lerp(layer[j] ?? b, b, t));
    out.push(...layer);
  }
  return out;
}

/** Parses path data and samples its geometry. Throws PathSyntaxError on anything a browser would reject. */
export function parsePath(d: string): ParsedPath {
  const numbers: string[] = [];
  const points: Point[] = [];
  let pen: Point = { x: 0, y: 0 };
  let start: Point = pen;
  let lastControl: Point | undefined;
  let lastKind = '';
  const commands = tokenize(d);
  if (commands.length === 0) throw new PathSyntaxError('empty path data');
  const first = commands[0]?.command;
  if (first !== 'M' && first !== 'm') throw new PathSyntaxError('path data must start with M or m');
  for (const { command, args } of commands) {
    numbers.push(...args);
    const kind = command.toLowerCase();
    const relative = command !== command.toUpperCase();
    const arity = ARITY[kind] ?? 0;
    if (arity === 0) {
      if (args.length > 0) throw new PathSyntaxError(`'${command}' takes no arguments`);
      points.push(start);
      pen = start;
      lastKind = 'z';
      continue;
    }
    if (args.length === 0 || args.length % arity !== 0) {
      throw new PathSyntaxError(
        `'${command}' needs a multiple of ${String(arity)} numbers, got ${String(args.length)}`,
      );
    }
    const values = args.map(Number);
    for (let i = 0; i < values.length; i += arity) {
      const v = values.slice(i, i + arity);
      const at = (x: number, y: number): Point => (relative ? { x: pen.x + x, y: pen.y + y } : { x, y });
      // A moveto's extra pairs are linetos.
      const effective = kind === 'm' && i > 0 ? 'l' : kind;
      let next: Point;
      let control: Point | undefined;
      switch (effective) {
        case 'm':
          next = at(v[0] ?? 0, v[1] ?? 0);
          start = next;
          points.push(next);
          break;
        case 'l':
          next = at(v[0] ?? 0, v[1] ?? 0);
          points.push(next);
          break;
        case 'h':
          next = { x: relative ? pen.x + (v[0] ?? 0) : (v[0] ?? 0), y: pen.y };
          points.push(next);
          break;
        case 'v':
          next = { x: pen.x, y: relative ? pen.y + (v[0] ?? 0) : (v[0] ?? 0) };
          points.push(next);
          break;
        case 'c': {
          const c1 = at(v[0] ?? 0, v[1] ?? 0);
          control = at(v[2] ?? 0, v[3] ?? 0);
          next = at(v[4] ?? 0, v[5] ?? 0);
          points.push(...bezier([pen, c1, control, next]));
          break;
        }
        case 's': {
          const c1 =
            lastKind === 'c' || lastKind === 's'
              ? { x: 2 * pen.x - (lastControl?.x ?? pen.x), y: 2 * pen.y - (lastControl?.y ?? pen.y) }
              : pen;
          control = at(v[0] ?? 0, v[1] ?? 0);
          next = at(v[2] ?? 0, v[3] ?? 0);
          points.push(...bezier([pen, c1, control, next]));
          break;
        }
        case 'q':
          control = at(v[0] ?? 0, v[1] ?? 0);
          next = at(v[2] ?? 0, v[3] ?? 0);
          points.push(...bezier([pen, control, next]));
          break;
        case 't':
          control =
            lastKind === 'q' || lastKind === 't'
              ? { x: 2 * pen.x - (lastControl?.x ?? pen.x), y: 2 * pen.y - (lastControl?.y ?? pen.y) }
              : pen;
          next = at(v[0] ?? 0, v[1] ?? 0);
          points.push(...bezier([pen, control, next]));
          break;
        default: {
          // 'a'
          if (v[3] !== 0 && v[3] !== 1) throw new PathSyntaxError('arc flag must be 0 or 1');
          if (v[4] !== 0 && v[4] !== 1) throw new PathSyntaxError('arc flag must be 0 or 1');
          next = at(v[5] ?? 0, v[6] ?? 0);
          points.push(...arcPoints(pen, v, next));
        }
      }
      lastControl = control;
      lastKind = effective;
      pen = next;
    }
  }
  return { numbers, points };
}

/** Digits after the decimal point of a number as written (`1.25` → 2, `3` → 0, `1e-3` → 3). */
export function decimals(written: string): number {
  const [mantissa = '', exponent] = written.toLowerCase().split('e');
  const fraction = mantissa.split('.')[1]?.length ?? 0;
  return Math.max(0, fraction - Number(exponent ?? 0));
}
