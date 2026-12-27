/**
 * `pnpm brand:promote <name>`: writes a variant's values into brand/brand.config.ts as a source edit, so the file
 * keeps its comments, order and layout. Only the changed atoms (tools/vite-plugin-brand/config-source.ts) are
 * rewritten: a changed scheme color replaces just its `{ light, dark }` literal, a comment above it stays. A field
 * the main file does not have is appended to its object. Prettier then formats the result like any other edit.
 */
import ts from 'typescript';
import {
  configChanges,
  deepEqual,
  isAtom,
  isPlainObject,
  propertyKey,
  tsLiteral,
  type ConfigChange,
} from '../../tools/vite-plugin-brand/config-source.ts';

/** Fields `brand:promote` never writes: the sticky identity (docs/rebranding.md#sticky-identity). */
export const STICKY_PATHS: readonly (readonly string[])[] = [
  ['app', 'identifier'],
  ['app', 'windows', 'upgradeCode'],
];

export class PromoteError extends Error {
  override readonly name = 'PromoteError';
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

function keyOf(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return undefined;
}

function propertyNamed(object: ts.ObjectLiteralExpression, key: string): ts.PropertyAssignment | undefined {
  // The last one wins in JS, as in an object literal with a repeated key.
  return object.properties
    .filter(
      (property): property is ts.PropertyAssignment =>
        ts.isPropertyAssignment(property) && keyOf(property.name) === key,
    )
    .at(-1);
}

/** Only plain `key: value` members: a spread or shorthand would hide where a value comes from. */
const isPlainLiteral = (object: ts.ObjectLiteralExpression): boolean =>
  object.properties.every(ts.isPropertyAssignment);

/** The object literal passed to `defineBrand(...)` (or exported as `brand`). */
export function brandObjectLiteral(source: ts.SourceFile): ts.ObjectLiteralExpression {
  let found: ts.ObjectLiteralExpression | undefined;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'defineBrand') {
      const argument = node.arguments[0];
      if (argument && ts.isObjectLiteralExpression(argument)) found = argument;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (!found) throw new PromoteError(`${source.fileName}: no \`defineBrand({ ... })\` object literal to edit`);
  return found;
}

/** The column of the line `position` is on, as spaces (for multi-line literals). */
function indentAt(text: string, position: number): string {
  const lineStart = text.lastIndexOf('\n', position - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? '';
}

function editsFor(
  text: string,
  object: ts.ObjectLiteralExpression,
  base: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>,
  path: readonly string[],
): Edit[] {
  const edits: Edit[] = [];
  const added: string[] = [];
  for (const key of Object.keys(next)) {
    const before = base[key];
    const after = next[key];
    if (key in base && deepEqual(before, after)) continue;
    const property = propertyNamed(object, key);
    if (property === undefined) {
      added.push(`${propertyKey(key)}: ${tsLiteral(after)},`);
      continue;
    }
    const init = property.initializer;
    if (
      ts.isObjectLiteralExpression(init) &&
      isPlainLiteral(init) &&
      isPlainObject(before) &&
      isPlainObject(after) &&
      !isAtom(before) &&
      !isAtom(after)
    ) {
      edits.push(...editsFor(text, init, before, after, [...path, key]));
    } else {
      const start = init.getStart();
      edits.push({ start, end: init.getEnd(), text: tsLiteral(after, indentAt(text, start)) });
    }
  }
  if (added.length > 0) {
    // After the last member (with the comma it lacks), before the closing brace; Prettier settles the layout.
    const last = object.properties.at(-1);
    if (last !== undefined && !object.properties.hasTrailingComma) {
      edits.push({ start: last.getEnd(), end: last.getEnd(), text: ',' });
    }
    const close = object.getEnd() - 1;
    edits.push({ start: close, end: close, text: `${added.join('\n')}\n` });
  }
  return edits;
}

function valueAt(value: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>((node, key) => (isPlainObject(node) ? node[key] : undefined), value);
}

export interface PromotePlan {
  /** The edited source (not yet formatted). */
  readonly text: string;
  readonly changes: readonly ConfigChange[];
}

/**
 * Plans the edit of `source` (the text of the main brand file, whose value is `base`) that makes it evaluate to
 * `next`. Refuses (PromoteError) to remove fields or to touch the sticky identity.
 */
export function planPromotion(source: string, base: unknown, next: unknown, fileName = 'brand.config.ts'): PromotePlan {
  if (!isPlainObject(base) || !isPlainObject(next)) throw new PromoteError('both brands must be plain objects');
  const changes = configChanges(base, next);
  const removed = changes.filter((change) => change.kind === 'removed');
  if (removed.length > 0) {
    throw new PromoteError(
      `the variant drops ${removed.map((change) => change.path.join('.')).join(', ')}; a variant must keep every field of the brand`,
    );
  }
  const touched = STICKY_PATHS.filter((stickyPath) => !deepEqual(valueAt(base, stickyPath), valueAt(next, stickyPath)));
  if (touched.length > 0) {
    throw new PromoteError(
      `the variant changes ${touched.map((p) => p.join('.')).join(', ')}, which is sticky identity (docs/rebranding.md#sticky-identity); edit it in brand/brand.config.ts by hand if you really mean to`,
    );
  }
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const edits = editsFor(source, brandObjectLiteral(sourceFile), base, next, []).sort((a, b) => b.start - a.start);
  let text = source;
  for (const edit of edits) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  return { text, changes };
}

/** One line per change: `color.accent: { light: '#…', dark: '#…' } → { … }`. */
export function describeChanges(changes: readonly ConfigChange[]): string[] {
  const short = (value: unknown): string => {
    if (value === undefined) return '(none)';
    const literal = tsLiteral(value).replace(/\s*\n\s*/g, ' ');
    return literal.length > 90 ? `${literal.slice(0, 87)}…` : literal;
  };
  return changes.map((change) => `${change.path.join('.')}: ${short(change.before)} → ${short(change.after)}`);
}
