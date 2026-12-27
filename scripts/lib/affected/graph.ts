/**
 * The repository's import graph, read statically (nothing is run): what `pnpm affected` walks from a change to the
 * tests that can see it. Every edge is a repo-relative path (forward slashes) or a synthetic id (`virtual:brand`).
 *
 * Read from each source file:
 *  - `import … from`, `import '…'`, `export … from`, `import(…)` (marked dynamic), `vi.mock('…')`;
 *  - `new URL('…', import.meta.url)` (workers and assets: loaded at once, so static);
 *  - `import.meta.glob(…)` patterns, expanded against the file list;
 *  - CSS `@import`, and the `<script src>` of an HTML entry;
 *  - type-only imports and exports are kept but marked `type`: they are erased before a test runs, so the test
 *    selection ignores them (the typecheck covers them).
 * Resolution: relative and root-relative (`/src/…`, Vite's) paths, a package's `imports` map (`#brand`), the
 * workspace packages' `exports` (`@cuckcode/sdk`), and `virtual:brand-*` (the brand plugin's modules: every
 * non-test file under brand/). A relative import that resolves to no file keeps its literal path,
 * so the importers of a deleted file are still found. Bare npm packages are outside the graph (a lockfile change
 * is handled by the rules instead).
 *
 *  - `path.join(BASE, 'src/cli.ts')` / `resolve(…)` with literal segments naming an existing file (edge kind `path`):
 *    a bundle entry, a spawned script, a file read at run time.
 * Not seen: a run-time file named any other way (a computed path, a glob read with fs). Those are what the wave gate
 * (T3) is for.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/**
 * static: loaded with its importer. dynamic: `import()`. path: a code file named by `path.join`/`path.resolve` with
 * literal segments (a bundle entry, a script a test spawns): a run-time dependency on it AND what it imports. read: a
 * non-code file named that way (HTML, JSON, Markdown read as text): a dependency on that file alone, never on what it
 * links to (closure() does not walk through it). type: erased before anything runs.
 */
export type EdgeKind = 'static' | 'dynamic' | 'path' | 'read' | 'type';

export interface Edge {
  readonly to: string;
  readonly kind: EdgeKind;
}

export interface Graph {
  /** Every file the graph knows (repo-relative). */
  readonly files: ReadonlySet<string>;
  /** file → what it imports. */
  readonly deps: ReadonlyMap<string, readonly Edge[]>;
  /** file → who imports it (the reverse of `deps`), with the edge kind. */
  readonly importers: ReadonlyMap<string, readonly Edge[]>;
}

export const VIRTUAL_BRAND = 'virtual:brand';
/** What the brand plugin's virtual modules are generated from (its own code is a build input: rules.ts). */
const VIRTUAL_BRAND_DIRS = ['brand/'];

const CODE_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const SCANNED_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|css|html)$/;
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '.jsx', '/index.ts', '/index.tsx', '/index.js'];

interface Raw {
  readonly spec: string;
  readonly kind: EdgeKind;
  /** An `import.meta.glob` pattern (or several). */
  readonly glob?: readonly string[];
}

/** Whether the scanner reads this file for imports. */
export function isScanned(file: string): boolean {
  return SCANNED_EXT.test(file) && !file.endsWith('.d.ts');
}

function stringArg(node: ts.Node | undefined): string | null {
  return node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : null;
}

function isImportMetaUrl(node: ts.Node | undefined): boolean {
  return (
    node !== undefined &&
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'url' &&
    ts.isMetaProperty(node.expression) &&
    node.expression.keywordToken === ts.SyntaxKind.ImportKeyword
  );
}

function globPatterns(node: ts.Node | undefined): readonly string[] {
  if (node === undefined) return [];
  const one = stringArg(node);
  if (one !== null) return [one];
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(stringArg).filter((s): s is string => s !== null);
  return [];
}

/** The imports of one TypeScript/JavaScript source text. */
export function readCodeImports(fileName: string, text: string): readonly Raw[] {
  const out: Raw[] = [];
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, false, scriptKind(fileName));
  const deep = /import\s*\(|import\.meta|vi\.(?:mock|doMock)\s*\(|\b(?:join|resolve)\s*\(/.test(text);
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const spec = stringArg(node.moduleSpecifier);
      if (spec !== null) out.push({ spec, kind: importIsTypeOnly(node) ? 'type' : 'static' });
      return;
    }
    if (ts.isExportDeclaration(node)) {
      const spec = stringArg(node.moduleSpecifier);
      if (spec !== null) out.push({ spec, kind: node.isTypeOnly ? 'type' : 'static' });
      return;
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const spec = stringArg(node.moduleReference.expression);
      if (spec !== null) out.push({ spec, kind: node.isTypeOnly ? 'type' : 'static' });
      return;
    }
    // Without a dynamic import, `import.meta` or `vi.mock` in the text, the top-level statements are all there is.
    if (!deep) return;
    visitDeep(node, out);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return out;
}

function visitDeep(node: ts.Node, out: Raw[]): void {
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword) {
      const spec = stringArg(node.arguments[0]);
      if (spec !== null) out.push({ spec, kind: 'dynamic' });
    } else if (ts.isIdentifier(callee) && (callee.text === 'join' || callee.text === 'resolve')) {
      const tail = literalTail(node.arguments);
      if (tail !== null) out.push({ spec: tail, kind: 'path' });
    } else if (ts.isPropertyAccessExpression(callee)) {
      const name = callee.name.text;
      const target = callee.expression;
      if ((name === 'mock' || name === 'doMock') && ts.isIdentifier(target) && target.text === 'vi') {
        const spec = stringArg(node.arguments[0]);
        if (spec !== null) out.push({ spec, kind: 'static' });
      } else if ((name === 'join' || name === 'resolve') && literalTail(node.arguments) !== null) {
        out.push({ spec: literalTail(node.arguments) ?? '', kind: 'path' });
      } else if (
        (name === 'glob' || name === 'globEager') &&
        ts.isMetaProperty(target) &&
        target.keywordToken === ts.SyntaxKind.ImportKeyword
      ) {
        const patterns = globPatterns(node.arguments[0]);
        if (patterns.length > 0) out.push({ spec: patterns[0] ?? '', kind: 'static', glob: patterns });
      }
    }
  } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL') {
    const args = node.arguments ?? [];
    const spec = stringArg(args[0]);
    if (spec === null || !isImportMetaUrl(args[1])) return;
    // A folder (`new URL('./migrations/', import.meta.url)`) is every file under it; the file's own folder is not
    // an import of anything in particular.
    if (spec === '' || spec === '.' || spec === './') return;
    if (spec.endsWith('/')) out.push({ spec, kind: 'static', glob: [`${spec}**`] });
    else out.push({ spec, kind: 'static' });
  }
}

/** `join(BASE, 'a', 'b.ts')`: the literal segments after the first argument, or null when any is not a literal. */
function literalTail(args: ts.NodeArray<ts.Expression>): string | null {
  if (args.length < 2) return null;
  const parts = args.slice(1).map(stringArg);
  if (parts.some((part) => part === null)) return null;
  const joined = parts.join('/');
  return /\.[a-z]+$/i.test(joined) ? joined : null;
}

function importIsTypeOnly(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (clause === undefined) return false; // `import './side-effect.ts'`
  if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
  if (clause.name !== undefined) return false;
  const bindings = clause.namedBindings;
  if (bindings === undefined || ts.isNamespaceImport(bindings)) return false;
  return bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
}

function scriptKind(fileName: string): ts.ScriptKind {
  if (fileName.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (fileName.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(?:js|mjs|cjs)$/.test(fileName)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/** The imports of a CSS or HTML file. */
export function readMarkupImports(fileName: string, text: string): readonly Raw[] {
  const out: Raw[] = [];
  const pattern = fileName.endsWith('.css')
    ? /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g
    : /<script\b[^>]*\bsrc=["']([^"']+)["']/g;
  for (const match of text.matchAll(pattern)) {
    if (match[1] !== undefined) out.push({ spec: match[1], kind: 'static' });
  }
  return out;
}

interface PackageImports {
  /** Directory of the package.json (repo-relative, '' for the root). */
  readonly dir: string;
  readonly imports: Readonly<Record<string, string>>;
}

interface WorkspacePackage {
  readonly name: string;
  readonly dir: string;
  readonly exports: Readonly<Record<string, string>>;
}

export interface ResolveContext {
  readonly root: string;
  readonly files: ReadonlySet<string>;
  readonly packageImports: readonly PackageImports[];
  readonly workspace: readonly WorkspacePackage[];
}

function readJson(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const raw: unknown = JSON.parse(text);
    return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A package.json `exports`/`imports` value flattened to subpath → file (the `default`/`import` condition). */
function flattenTargets(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof value === 'string') {
    out['.'] = value;
    return out;
  }
  if (typeof value !== 'object' || value === null) return out;
  for (const [key, target] of Object.entries(value as Record<string, unknown>)) {
    const file = pickCondition(target);
    if (file !== null) out[key] = file;
  }
  return out;
}

function pickCondition(target: unknown): string | null {
  if (typeof target === 'string') return target;
  if (typeof target !== 'object' || target === null) return null;
  const record = target as Record<string, unknown>;
  for (const condition of ['import', 'default', 'node', 'types']) {
    const picked = pickCondition(record[condition]);
    if (picked !== null) return picked;
  }
  return null;
}

/** The package.json files of the repo (from the file list) as resolution context. */
export function resolveContext(root: string, files: ReadonlySet<string>, read: ReadFile): ResolveContext {
  const packageImports: PackageImports[] = [];
  const workspace: WorkspacePackage[] = [];
  for (const file of files) {
    if (path.posix.basename(file) !== 'package.json') continue;
    const json = readJson(read(file));
    if (json === null) continue;
    const dir = path.posix.dirname(file) === '.' ? '' : path.posix.dirname(file);
    if (json['imports'] !== undefined) packageImports.push({ dir, imports: flattenTargets(json['imports']) });
    const name = json['name'];
    if (typeof name === 'string' && dir !== '') {
      const exportsMap = flattenTargets(json['exports'] ?? json['main']);
      workspace.push({ name, dir, exports: exportsMap });
    }
  }
  packageImports.sort((a, b) => b.dir.length - a.dir.length);
  return { root, files, packageImports, workspace };
}

const join = (...parts: string[]): string => path.posix.normalize(path.posix.join(...parts)).replace(/^\.\//, '');

function existing(ctx: ResolveContext, candidate: string): string {
  for (const suffix of RESOLVE_SUFFIXES) {
    if (ctx.files.has(candidate + suffix)) return candidate + suffix;
  }
  // `./x.js` written for a `./x.ts` source.
  const swapped = candidate.replace(/\.(m?)js$/, '.$1ts');
  if (swapped !== candidate && ctx.files.has(swapped)) return swapped;
  return candidate;
}

/** A subpath pattern export (`"./internal/*": "./src/*"`) applied to `subpath`, the longest matching key first. */
function wildcardTarget(exportsMap: Readonly<Record<string, string>>, subpath: string): string | undefined {
  const keys = Object.keys(exportsMap)
    .filter((key) => key.endsWith('*') && subpath.startsWith(key.slice(0, -1)))
    .sort((a, b) => b.length - a.length);
  const key = keys[0];
  if (key === undefined) return undefined;
  return exportsMap[key]?.replace('*', subpath.slice(key.length - 1));
}

/** Resolves one specifier written in `from` to a repo-relative path or a synthetic id; null = outside the graph. */
export function resolveSpec(ctx: ResolveContext, from: string, rawSpec: string): string | null {
  const spec = rawSpec.replace(/\?.*$/s, '');
  if (spec === '') return null;
  if (spec.startsWith('virtual:brand')) return VIRTUAL_BRAND;
  if (spec.startsWith('./') || spec.startsWith('../')) {
    const target = join(path.posix.dirname(from), spec);
    return target.startsWith('..') ? null : existing(ctx, target);
  }
  if (spec.startsWith('/')) return existing(ctx, join(spec.slice(1)));
  if (spec.startsWith('#')) {
    for (const pkg of ctx.packageImports) {
      if (pkg.dir !== '' && !from.startsWith(`${pkg.dir}/`)) continue;
      const target = pkg.imports[spec];
      if (target !== undefined) return existing(ctx, join(pkg.dir, target));
    }
    return null;
  }
  for (const pkg of ctx.workspace) {
    if (spec !== pkg.name && !spec.startsWith(`${pkg.name}/`)) continue;
    const subpath = spec === pkg.name ? '.' : `.${spec.slice(pkg.name.length)}`;
    const target = pkg.exports[subpath] ?? wildcardTarget(pkg.exports, subpath);
    return target !== undefined ? existing(ctx, join(pkg.dir, target)) : existing(ctx, join(pkg.dir, subpath));
  }
  return null;
}

/** Repo-relative glob for an `import.meta.glob` pattern written in `from`. */
function globFor(from: string, pattern: string): string {
  if (pattern.startsWith('/')) return pattern.slice(1);
  return join(path.posix.dirname(from), pattern);
}

function expandGlob(ctx: ResolveContext, from: string, patterns: readonly string[]): readonly string[] {
  // `new URL('../../', import.meta.url)` naming the repository root is a base path, not a dependency on everything.
  const include = patterns
    .filter((p) => !p.startsWith('!'))
    .map((p) => globFor(from, p))
    .filter((g) => g !== '**' && !g.startsWith('..'));
  const exclude = patterns.filter((p) => p.startsWith('!')).map((p) => globFor(from, p.slice(1)));
  const out: string[] = [];
  for (const file of ctx.files) {
    if (include.some((g) => path.posix.matchesGlob(file, g)) && !exclude.some((g) => path.posix.matchesGlob(file, g)))
      out.push(file);
  }
  return out;
}

export type ReadFile = (file: string) => string | null;

/** Builds the graph over `files` (repo-relative). `read` returns a file's text (null when unreadable). */
export function buildGraph(root: string, files: readonly string[], read?: ReadFile): Graph {
  const fileSet = new Set(files);
  const reader: ReadFile =
    read ??
    ((file) => {
      const abs = path.join(root, file);
      return existsSync(abs) ? readFileSync(abs, 'utf8') : null;
    });
  const ctx = resolveContext(root, fileSet, reader);
  const deps = new Map<string, Edge[]>();
  const add = (from: string, to: string, kind: EdgeKind): void => {
    if (to === from) return;
    const list = deps.get(from) ?? [];
    const prior = list.find((edge) => edge.to === to);
    if (prior === undefined) list.push({ to, kind });
    else if (rank(kind) > rank(prior.kind)) list[list.indexOf(prior)] = { to, kind };
    deps.set(from, list);
  };
  for (const file of files) {
    if (!isScanned(file)) continue;
    const text = reader(file);
    if (text === null) continue;
    const raws = CODE_EXT.test(file) ? readCodeImports(file, text) : readMarkupImports(file, text);
    for (const raw of raws) {
      if (raw.glob !== undefined) {
        for (const match of expandGlob(ctx, file, raw.glob)) add(file, match, raw.kind);
        continue;
      }
      if (raw.kind === 'path') {
        // The base is unknown (the file's folder, the repo root, …): an existing file either way counts.
        const spec = raw.spec.replace(/^\/+/, '');
        for (const candidate of [join(path.posix.dirname(file), spec), join(spec)])
          if (!candidate.startsWith('..') && fileSet.has(candidate))
            add(file, candidate, CODE_EXT.test(candidate) ? 'path' : 'read');
        continue;
      }
      const target = resolveSpec(ctx, file, raw.spec);
      if (target !== null) add(file, target, raw.kind);
    }
  }
  for (const file of files) {
    if (VIRTUAL_BRAND_DIRS.some((dir) => file.startsWith(dir)) && !/\.test\.tsx?$/.test(file))
      add(VIRTUAL_BRAND, file, 'static');
  }
  return withImporters(fileSet, deps);
}

/** static beats dynamic beats path beats type: a file imported both ways counts as the stronger edge. */
function rank(kind: EdgeKind): number {
  return { static: 4, dynamic: 3, path: 2, read: 1, type: 0 }[kind];
}

/** Adds edges (e.g. every test → its project's setup files) and returns the completed graph. */
export function withImporters(files: ReadonlySet<string>, deps: ReadonlyMap<string, readonly Edge[]>): Graph {
  const importers = new Map<string, Edge[]>();
  for (const [from, edges] of deps) {
    for (const edge of edges) {
      const list = importers.get(edge.to) ?? [];
      list.push({ to: from, kind: edge.kind });
      importers.set(edge.to, list);
    }
  }
  return { files, deps, importers };
}

export function addEdges(graph: Graph, extra: ReadonlyMap<string, readonly Edge[]>): Graph {
  const deps = new Map<string, Edge[]>();
  for (const [from, edges] of graph.deps) deps.set(from, [...edges]);
  for (const [from, edges] of extra) deps.set(from, [...(deps.get(from) ?? []), ...edges]);
  return withImporters(graph.files, deps);
}

/**
 * Walks `start` along `edges` (forward `deps`, or `importers` with `reverse`), following only the given edge kinds.
 * A `read` edge ends the walk: forward, the file read is included but not walked into; in reverse, only a start file's
 * readers are followed (a file that reads B as text does not depend on what B imports).
 */
export function closure(
  start: Iterable<string>,
  edges: ReadonlyMap<string, readonly Edge[]>,
  kinds: ReadonlySet<EdgeKind>,
  reverse = false,
): Set<string> {
  const starts = new Set(start);
  const seen = new Set<string>();
  const expanded = new Set<string>();
  const queue: [string, boolean][] = [...starts].map((file): [string, boolean] => [file, true]);
  while (queue.length > 0) {
    const item = queue.pop();
    if (item === undefined) continue;
    const [next, expand] = item;
    seen.add(next);
    if (!expand || expanded.has(next)) continue;
    expanded.add(next);
    for (const edge of edges.get(next) ?? []) {
      if (!kinds.has(edge.kind)) continue;
      if (edge.kind === 'read' && reverse && !starts.has(next)) continue;
      const deeper = !(edge.kind === 'read' && !reverse);
      if (!(deeper ? expanded : seen).has(edge.to)) queue.push([edge.to, deeper]);
    }
  }
  return seen;
}

/** One shortest import chain from `from` to `to` (inclusive), or null: the "why" behind a selection. */
export function importChain(
  graph: Graph,
  from: string,
  to: string,
  kinds: ReadonlySet<EdgeKind>,
): readonly string[] | null {
  const parent = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  // The queue grows while it is read: for-of visits what is pushed during the walk (breadth first).
  for (const next of queue) {
    if (next === to) {
      const chain: string[] = [];
      for (let at: string | null = to; at !== null; at = parent.get(at) ?? null) chain.unshift(at);
      return chain;
    }
    for (const edge of graph.deps.get(next) ?? []) {
      if (!kinds.has(edge.kind) || parent.has(edge.to)) continue;
      parent.set(edge.to, next);
      queue.push(edge.to);
    }
  }
  return null;
}

export const RUNTIME_EDGES: ReadonlySet<EdgeKind> = new Set(['static', 'dynamic', 'path', 'read']);
export const STATIC_EDGES: ReadonlySet<EdgeKind> = new Set(['static']);
