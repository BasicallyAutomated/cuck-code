/**
 * check:icons — validates the icon set (packages/ui/src/Icon) against the glyph grammar of docs/design-bible/07-graphics.md:
 *  - every IconName has a base-set glyph (ICON_GLYPHS), and nothing else is mapped;
 *  - every brand glyph mapping (BRAND_GLYPHS) names an IconName and points at a drawing in glyphs/drawings.ts;
 *  - `Icon` draws brand glyphs on the 24 grid, stroke-only in currentColor, with round caps and joins
 *    (glyphs/render.ts);
 *  - every drawing (and its `small` variant): 1–4 paths, at most one accent path, path data that parses, only the
 *    keys `d` and `accent` (no fill, colour or width), every point of the drawn geometry inside the 2–22 keyline,
 *    and coordinates written with two decimals at most.
 * Usage: node scripts/check-icons.ts
 */
import { pathToFileURL } from 'node:url';
import { DRAWINGS } from '@cuckcode/ui/internal/Icon/glyphs/drawings.ts';
import { GLYPH_GRID, GLYPH_SVG_ATTRIBUTES } from '@cuckcode/ui/internal/Icon/glyphs/render.ts';
import { ICON_NAMES } from '@cuckcode/ui/internal/Icon/names.ts';
import { BRAND_GLYPHS, ICON_GLYPHS } from '@cuckcode/ui/internal/Icon/registry.ts';
import { decimals, parsePath, PathSyntaxError } from './lib/svg-path.ts';

export const GRID = 24;
export const KEYLINE = { min: 2, max: 22 } as const;
export const MAX_PATHS = 4;
export const MAX_ACCENTS = 1;
export const MAX_DECIMALS = 2;
/** Sampling and float noise: a point this far past the keyline still counts as on it. */
const EPSILON = 0.01;

const ALLOWED_KEYS: ReadonlySet<string> = new Set(['d', 'accent']);

/** Problems with one drawing (`where` prefixes every message, e.g. `gauge.small[1]`). */
export function checkDrawing(where: string, glyph: unknown): string[] {
  if (typeof glyph !== 'object' || glyph === null) return [`${where}: not a glyph object`];
  const problems: string[] = [];
  const record = glyph as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== 'paths' && key !== 'small') problems.push(`${where}: unknown key '${key}' (only paths and small)`);
  }
  problems.push(...checkPaths(`${where}.paths`, record['paths']));
  if (record['small'] !== undefined) problems.push(...checkPaths(`${where}.small`, record['small']));
  return problems;
}

function checkPaths(where: string, paths: unknown): string[] {
  if (!Array.isArray(paths)) return [`${where}: must be an array of paths`];
  const problems: string[] = [];
  if (paths.length === 0) problems.push(`${where}: needs at least one path`);
  if (paths.length > MAX_PATHS) {
    problems.push(`${where}: ${String(paths.length)} paths, at most ${String(MAX_PATHS)} (simplify the glyph)`);
  }
  const accents = paths.filter((path) => (path as Record<string, unknown> | null)?.['accent'] !== undefined).length;
  if (accents > MAX_ACCENTS) problems.push(`${where}: ${String(accents)} accent paths, at most ${String(MAX_ACCENTS)}`);
  paths.forEach((path: unknown, index) => {
    problems.push(...checkPath(`${where}[${String(index)}]`, path));
  });
  return problems;
}

function checkPath(where: string, path: unknown): string[] {
  if (typeof path !== 'object' || path === null) return [`${where}: not a path object`];
  const record = path as Record<string, unknown>;
  const problems: string[] = [];
  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) {
      problems.push(
        `${where}: '${key}' is not allowed: glyphs are stroke-only in currentColor (Icon sets fill, stroke, width, caps)`,
      );
    }
  }
  if (record['accent'] !== undefined && record['accent'] !== true)
    problems.push(`${where}: accent must be true or absent`);
  const d = record['d'];
  if (typeof d !== 'string') return [...problems, `${where}: d must be path data`];
  let parsed;
  try {
    parsed = parsePath(d);
  } catch (error) {
    if (error instanceof PathSyntaxError) return [...problems, `${where}: bad path data: ${error.message}`];
    throw error;
  }
  const precise = parsed.numbers.filter((n) => decimals(n) > MAX_DECIMALS);
  if (precise.length > 0) {
    problems.push(
      `${where}: round coordinates to ${String(MAX_DECIMALS)} decimals (${precise.slice(0, 3).join(', ')})`,
    );
  }
  const xs = parsed.points.map((point) => point.x);
  const ys = parsed.points.map((point) => point.y);
  const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  if (
    box.minX < KEYLINE.min - EPSILON ||
    box.minY < KEYLINE.min - EPSILON ||
    box.maxX > KEYLINE.max + EPSILON ||
    box.maxY > KEYLINE.max + EPSILON
  ) {
    const f = (n: number): string => n.toFixed(2);
    problems.push(
      `${where}: crosses the ${String(KEYLINE.min)}–${String(KEYLINE.max)} keyline (spans x ${f(box.minX)}–${f(box.maxX)}, y ${f(box.minY)}–${f(box.maxY)})`,
    );
  }
  return problems;
}

export interface IconSet {
  readonly names: readonly string[];
  readonly base: Readonly<Record<string, unknown>>;
  readonly brand: Readonly<Record<string, unknown>>;
  readonly drawings: Readonly<Record<string, unknown>>;
  readonly svg: Readonly<Record<string, string>>;
  readonly grid: number;
}

/** Every problem with the whole set; empty when it follows the grammar. */
export function checkIconSet(set: IconSet): string[] {
  const problems: string[] = [];
  const names = new Set(set.names);
  for (const name of set.names) {
    if (set.base[name] === undefined)
      problems.push(`${name}: no base-set glyph in ICON_GLYPHS (every IconName needs one)`);
  }
  for (const name of Object.keys(set.base)) {
    if (!names.has(name)) problems.push(`ICON_GLYPHS.${name}: not an IconName (add it to ICON_NAMES or remove it)`);
  }
  const drawn = new Set(Object.values(set.drawings));
  for (const [name, glyph] of Object.entries(set.brand)) {
    if (!names.has(name)) problems.push(`BRAND_GLYPHS.${name}: not an IconName`);
    if (!drawn.has(glyph)) problems.push(`BRAND_GLYPHS.${name}: must point at a drawing in glyphs/drawings.ts`);
  }
  const expected: Readonly<Record<string, string>> = {
    viewBox: `0 0 ${String(GRID)} ${String(GRID)}`,
    fill: 'none',
    stroke: 'currentColor',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  };
  if (set.grid !== GRID) problems.push(`glyph grid is ${String(set.grid)}, must be ${String(GRID)}`);
  for (const [attribute, value] of Object.entries(expected)) {
    if (set.svg[attribute] !== value) {
      problems.push(`Icon draws brand glyphs with ${attribute}="${String(set.svg[attribute])}", must be "${value}"`);
    }
  }
  for (const key of Object.keys(set.svg)) {
    if (/^(strokeWidth|stroke-width|width|height|style|class|className|id)$/.test(key)) {
      problems.push(`Icon must not bake '${key}' into brand glyphs (the CSS sets size and stroke from tokens)`);
    }
  }
  for (const [name, glyph] of Object.entries(set.drawings)) problems.push(...checkDrawing(name, glyph));
  return problems;
}

function main(): void {
  const problems = checkIconSet({
    names: ICON_NAMES,
    base: ICON_GLYPHS,
    brand: BRAND_GLYPHS,
    drawings: DRAWINGS,
    svg: GLYPH_SVG_ATTRIBUTES,
    grid: GLYPH_GRID,
  });
  if (problems.length > 0) {
    process.stderr.write(`check:icons: ${String(problems.length)} problem(s)\n  ${problems.join('\n  ')}\n`);
    process.exit(1);
  }
  const brandCount = Object.keys(BRAND_GLYPHS).length;
  process.stdout.write(
    `check:icons: ${String(ICON_NAMES.length)} names mapped, ${String(Object.keys(DRAWINGS).length)} brand drawings valid, ${String(brandCount)} names drawn with them\n`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
