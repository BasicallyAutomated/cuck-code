/**
 * Brand config values as TypeScript source text, and the difference between two brands. Pure and
 * environment-neutral: `pnpm brand:promote` (scripts/brand-variants.ts) writes a variant's values into
 * brand/brand.config.ts with it, and the dev gallery's tuning panel builds its "Copy as config" fragment and its
 * downloadable variant file with it.
 *
 * A brand is diffed down to its **atoms**: plain objects whose values are all primitives or arrays (a scheme color
 * `{ light, dark }`, a type step, `radiusRoles`, the `space` scale) and anything that is not a plain object. An
 * atom changes as a whole, so every fragment field can replace the field of the same name as it stands.
 */

/** A path of object keys from the brand root (`['color', 'accent']`). */
export type ConfigPath = readonly string[];

export interface ConfigChange {
  readonly path: ConfigPath;
  /** `changed`: in both; `added`: only in `next`; `removed`: only in `base`. */
  readonly kind: 'changed' | 'added' | 'removed';
  readonly before: unknown;
  readonly after: unknown;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
/** Lines up to this width stay on one line. */
const INLINE_WIDTH = 72;

export function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** An object whose values are all primitives or arrays: compared and written as one unit. */
export function isAtom(value: unknown): boolean {
  return !isPlainObject(value) || Object.values(value).every((child) => !isPlainObject(child));
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => key in b && deepEqual(a[key], b[key]));
  }
  return false;
}

/** Every atom that differs between `base` and `next`, in `next`'s key order (removals last). */
export function configChanges(base: unknown, next: unknown, path: ConfigPath = []): ConfigChange[] {
  if (deepEqual(base, next)) return [];
  if (!isPlainObject(base) || !isPlainObject(next) || isAtom(base) || isAtom(next)) {
    return [{ path, kind: 'changed', before: base, after: next }];
  }
  const changes: ConfigChange[] = [];
  for (const key of Object.keys(next)) {
    changes.push(
      ...(key in base
        ? configChanges(base[key], next[key], [...path, key])
        : [{ path: [...path, key], kind: 'added' as const, before: undefined, after: next[key] }]),
    );
  }
  for (const key of Object.keys(base)) {
    if (!(key in next)) changes.push({ path: [...path, key], kind: 'removed', before: base[key], after: undefined });
  }
  return changes;
}

/** The changed atoms of `next` as one nested object (removals are not representable and are left out). */
export function changedTree(base: unknown, next: unknown): Record<string, unknown> {
  const tree: Record<string, unknown> = {};
  for (const change of configChanges(base, next)) {
    if (change.kind === 'removed' || change.path.length === 0) continue;
    let node = tree;
    change.path.slice(0, -1).forEach((key) => {
      const child = node[key];
      if (isPlainObject(child)) node = child;
      else {
        const created: Record<string, unknown> = {};
        node[key] = created;
        node = created;
      }
    });
    node[change.path[change.path.length - 1] ?? ''] = change.after;
  }
  return tree;
}

/** A single-quoted TypeScript string literal (the repo's Prettier style). */
export function stringLiteral(value: string): string {
  const escaped = value.replace(/[\\'\n\r\t\u2028\u2029]/g, (char) => {
    switch (char) {
      case '\\':
        return '\\\\';
      case "'":
        return "\\'";
      case '\n':
        return '\\n';
      case '\r':
        return '\\r';
      case '\t':
        return '\\t';
      default:
        return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
    }
  });
  return `'${escaped}'`;
}

/** An object key as written in source: bare when it is an identifier, quoted otherwise (`'0.5'`, `'2xl'`). */
export function propertyKey(key: string): string {
  return IDENTIFIER.test(key) ? key : stringLiteral(key);
}

/** A member access for a path (`base.color.accent`, `base.space['0.5']`). */
export function memberPath(root: string, path: ConfigPath): string {
  return path.reduce((out, key) => (IDENTIFIER.test(key) ? `${out}.${key}` : `${out}[${stringLiteral(key)}]`), root);
}

const NUMERIC_KEY = /^\d+(?:\.\d+)?$/;

/**
 * An object's entries in reading order. JavaScript lists integer-like keys first (`'1'` before `'0.5'`), so a scale
 * keyed by numbers (`space`) is put back in numeric order, as brand files write it.
 */
function orderedEntries(value: Readonly<Record<string, unknown>>): [string, unknown][] {
  const entries = Object.entries(value);
  return entries.length > 1 && entries.every(([key]) => NUMERIC_KEY.test(key))
    ? entries.sort(([a], [b]) => Number(a) - Number(b))
    : entries;
}

/** TypeScript source for a plain-data value (strings, numbers, booleans, null, arrays, plain objects). */
export function tsLiteral(value: unknown, indent = ''): string {
  if (typeof value === 'string') return stringLiteral(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`cannot write ${String(value)} as brand data`);
    return String(value);
  }
  if (typeof value === 'boolean' || value === null) return String(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const items = value.map((item) => tsLiteral(item, inner));
    const flat = `[${items.join(', ')}]`;
    return flat.length + indent.length <= INLINE_WIDTH && !flat.includes('\n')
      ? flat
      : `[\n${items.map((item) => `${inner}${item},`).join('\n')}\n${indent}]`;
  }
  if (isPlainObject(value)) {
    const entries = orderedEntries(value).map(([key, child]) => `${propertyKey(key)}: ${tsLiteral(child, inner)}`);
    if (entries.length === 0) return '{}';
    const flat = `{ ${entries.join(', ')} }`;
    return flat.length + indent.length <= INLINE_WIDTH && !flat.includes('\n')
      ? flat
      : `{\n${entries.map((entry) => `${inner}${entry},`).join('\n')}\n${indent}}`;
  }
  throw new Error(`cannot write a ${typeof value} as brand data`);
}

/**
 * The changed fields of `next` as a brand-config fragment: one `key: value,` line per top-level field, nested down
 * to the changed atoms. Empty string when nothing changed.
 */
export function configFragment(base: unknown, next: unknown): string {
  const tree = changedTree(base, next);
  return Object.entries(tree)
    .map(([key, value]) => `${propertyKey(key)}: ${tsLiteral(value)},`)
    .join('\n');
}

/** `{ ...base.<path>, key: value }` down to the changed atoms; atoms are written whole. */
function spreadSource(
  tree: Readonly<Record<string, unknown>>,
  base: unknown,
  path: ConfigPath,
  indent: string,
): string {
  const inner = `${indent}  `;
  const lines = [`${inner}...${memberPath('base', path)},`];
  for (const [key, value] of Object.entries(tree)) {
    const baseValue = isPlainObject(base) ? base[key] : undefined;
    const written =
      isPlainObject(value) && isPlainObject(baseValue) && !isAtom(baseValue)
        ? spreadSource(value, baseValue, [...path, key], inner)
        : tsLiteral(value, inner);
    lines.push(`${inner}${propertyKey(key)}: ${written},`);
  }
  return `{\n${lines.join('\n')}\n${indent}}`;
}

/** A saved variant's name: kebab-case (`brand/variants/<name>.ts`, `pnpm brand:use <name>`). */
export const VARIANT_NAME_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

/**
 * A complete `brand/variants/<name>.ts`: the main brand spread, with the changed fields of `next` on top, so the
 * variant follows every later change to the fields it does not touch.
 */
export function variantSource(name: string, base: unknown, next: unknown): string {
  if (!VARIANT_NAME_RE.test(name)) throw new Error(`variant name "${name}" must be kebab-case (a-z, 0-9, -)`);
  const body = spreadSource(changedTree(base, next), base, [], '');
  return [
    '/**',
    ` * Design variant "${name}": the main brand with the fields below changed (saved from /__gallery?tune).`,
    ` * Preview it with \`pnpm brand:use ${name}\`; make it the brand with \`pnpm brand:promote ${name}\`.`,
    ' */',
    "import { brand as base } from '../brand.config.ts';",
    "import { defineBrand } from '../types.ts';",
    '',
    `export const brand = defineBrand(${body});`,
    '',
  ].join('\n');
}
