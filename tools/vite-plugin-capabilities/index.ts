/**
 * Capability folding — makes a switched-off capability (config/capabilities.ts) dead code in production builds.
 *
 * Source reads a switch as `CAPABILITIES.<group>.<key>`, an imported object, and Rolldown does not fold property
 * reads of an imported object: `CAPABILITIES.commandPalette.enabled ? <Host /> : null` kept the host, its lazy
 * dialog and everything they import, switched off or not. This plugin replaces each such read in app code with
 * the switch's literal value at build time, so the minifier drops the dead branch and, with it, every module
 * (and lazy chunk) only that branch reached.
 *
 * Source keeps the `CAPABILITIES.x.y` form (`as boolean` in the config keeps lint from calling the branches
 * constant), and tests and the dev server see the real object (the plugin is build-only), so `vi.mock` seams work.
 *
 * Replacements keep every character's position (`(true        )`), so the transform returns `map: null` and the
 * module's existing source map stays exact. Only property-access expressions on the `CAPABILITIES` identifier are
 * touched: type positions (`typeof CAPABILITIES`), comments and strings are left alone, and so is a read whose
 * value is not a boolean, string or number (a whole group object, for example).
 *
 * Workbench placements (config/workbench.ts) fold the same way: `WORKBENCH.<module>` becomes its placement's literal,
 * so an owner's `WORKBENCH.memory !== 'off' ? [module] : []` drops a switched-off module and its lazy panel.
 */
import ts from 'typescript';
import type { Plugin } from 'vite';

export type CapabilityValues = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

const ROOT_NAME = 'CAPABILITIES';
const PLACEMENT_ROOT = 'WORKBENCH';
const APP_SOURCE = /\/src\/.*\.tsx?$/;

function literal(value: unknown): string | undefined {
  return typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string'
    ? JSON.stringify(value)
    : undefined;
}

/** Same-length replacement: `(value   )`, or undefined when the read is too short to hold it (never in practice). */
function padded(value: string, length: number): string | undefined {
  const text = `(${value}`;
  return text.length + 1 > length ? undefined : `${text}${' '.repeat(length - text.length - 1)})`;
}

/** Writes or deletes a property path (the read would be an assignment target): not foldable. */
function isWriteTarget(node: ts.Node): boolean {
  const parent = node.parent;
  if (ts.isBinaryExpression(parent) && parent.left === node) {
    return (
      parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    );
  }
  return ts.isDeleteExpression(parent) || ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent);
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** Applies same-length edits (non-overlapping) to `code`. */
function applyEdits(code: string, edits: readonly Edit[]): string {
  let out = code;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

/**
 * The same-length edits that fold every read `<root>.<a>` (depth 1) or `<root>.<a>.<b>` (depth 2) whose value
 * `valueOf` knows into its literal.
 */
function foldEdits(
  source: ts.SourceFile,
  root: string,
  depth: 1 | 2,
  valueOf: (names: readonly string[]) => unknown,
): Edit[] {
  const edits: Edit[] = [];
  const names = (node: ts.PropertyAccessExpression): string[] | undefined => {
    if (depth === 1) {
      return ts.isIdentifier(node.expression) && node.expression.text === root ? [node.name.text] : undefined;
    }
    const inner = node.expression;
    return ts.isPropertyAccessExpression(inner) && ts.isIdentifier(inner.expression) && inner.expression.text === root
      ? [inner.name.text, node.name.text]
      : undefined;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && !isWriteTarget(node)) {
      const path = names(node);
      const value = path === undefined ? undefined : literal(valueOf(path));
      const start = node.getStart(source);
      const text = value === undefined ? undefined : padded(value, node.end - start);
      if (text !== undefined) {
        edits.push({ start, end: node.end, text });
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return edits;
}

const parse = (code: string, fileName: string): ts.SourceFile =>
  ts.createSourceFile(
    fileName,
    code,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

/** Replaces every `CAPABILITIES.<group>.<key>` read in `code` with its value; undefined when nothing changed. */
export function foldCapabilities(code: string, fileName: string, values: CapabilityValues): string | undefined {
  if (!code.includes(`${ROOT_NAME}.`)) return undefined;
  const edits = foldEdits(parse(code, fileName), ROOT_NAME, 2, ([group = '', key = '']) => values[group]?.[key]);
  return edits.length === 0 ? undefined : applyEdits(code, edits);
}

/** Workbench placements by module id (config/workbench.ts's WORKBENCH). */
export type PlacementValues = Readonly<Record<string, string>>;

/** Replaces every `WORKBENCH.<module>` read in `code` with its placement; undefined when nothing changed. */
export function foldPlacements(code: string, fileName: string, placements: PlacementValues): string | undefined {
  if (!code.includes(`${PLACEMENT_ROOT}.`)) return undefined;
  const edits = foldEdits(parse(code, fileName), PLACEMENT_ROOT, 1, ([id = '']) =>
    Object.hasOwn(placements, id) ? placements[id] : undefined,
  );
  return edits.length === 0 ? undefined : applyEdits(code, edits);
}

/**
 * Build-only: folds the switches of `values` (config/capabilities.ts's CAPABILITIES) and, when given, the workbench
 * placements (config/workbench.ts's WORKBENCH) into app modules.
 */
export function capabilitiesPlugin(values: CapabilityValues, placements: PlacementValues = {}): Plugin {
  return {
    name: 'app:fold-capabilities',
    apply: 'build',
    enforce: 'pre',
    transform: {
      filter: { id: APP_SOURCE, code: /\bCAPABILITIES\.|\bWORKBENCH\./ },
      handler(code, id) {
        const switches = foldCapabilities(code, id, values) ?? code;
        const folded = foldPlacements(switches, id, placements) ?? switches;
        return folded === code ? null : { code: folded, map: null };
      },
    },
  };
}
