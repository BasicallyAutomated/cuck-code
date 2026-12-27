/**
 * BROWSER_DEPS (tests/setup/browser-deps.ts) lists every bare module the browser Vitest projects load, so Vite
 * optimizes them before the first test. A missing entry is discovered mid-run, which re-optimizes and reloads
 * every open test page — and, with runs in parallel, used to break them (vitest.config.ts header).
 *
 * The graph walked here is what a browser run loads: from every browser test file and setup file, through
 * static imports and re-exports (type-only ones carry no code), dynamic `import()` (lazy routes), `#brand`,
 * and the worker entries referenced by `new URL('…', import.meta.url)` — except the Tauri adapter
 * (src/platform/tauri), which only a Tauri runtime imports.
 */
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { BROWSER_DEPS } from '../setup/browser-deps.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const ENTRY_GLOBS = [
  'tests/browser/**/*.test.{ts,tsx}',
  'src/**/*.browser.test.{ts,tsx}',
  'packages/{ui,chat-ui}/src/**/*.browser.test.{ts,tsx}',
  'tests/setup/browser.ts',
] as const;
/** The workspace UI kits: their specifiers are source the page loads, followed like relative imports. */
const KITS: Readonly<Record<string, string>> = {
  '@cuckcode/ui': 'packages/ui',
  '@cuckcode/chat-ui': 'packages/chat-ui',
};

/**
 * The source file a kit specifier names (through its package.json `exports`), or undefined for any other. A Vite
 * query (`?raw`, `?url`) names the same file.
 */
function kitFile(request: string): string | undefined {
  const specifier = request.replace(/\?.*$/, '');
  const name = Object.keys(KITS).find((kit) => specifier === kit || specifier.startsWith(`${kit}/`));
  if (name === undefined) return undefined;
  const dir = path.join(ROOT, KITS[name] ?? '');
  const exports = (
    JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { exports: Record<string, string> }
  ).exports;
  const subpath = `.${specifier.slice(name.length)}`;
  const direct = exports[subpath];
  if (direct !== undefined) return path.join(dir, direct);
  const wildcard = Object.entries(exports).find(([key]) => key.endsWith('/*') && subpath.startsWith(key.slice(0, -1)));
  return wildcard === undefined
    ? undefined
    : path.join(dir, wildcard[1].replace('*', subpath.slice(wildcard[0].length - 1)));
}
/** Bare specifiers that are not npm dependencies of the page. */
const NOT_DEPENDENCIES = /^(?:vitest(?:\/.*)?|virtual:.*|node:.*)$/;
/** Only a Tauri runtime takes the dynamic import into here (src/platform/index.ts). */
const TAURI_ONLY = path.join(ROOT, 'src/platform/tauri') + path.sep;

function moduleSpecifiers(file: string): { readonly specifiers: string[]; readonly workerUrls: string[] } {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const specifiers: string[] = [];
  const workerUrls: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (node.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.isTypeOnly) specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'URL' &&
      node.arguments?.[0] &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      node.arguments[1]?.getText(source) === 'import.meta.url'
    ) {
      workerUrls.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { specifiers, workerUrls };
}

/** Bare specifiers reachable from the browser entries, each with one file that imports it. */
function reachableBareImports(): Map<string, string> {
  const bare = new Map<string, string>();
  const seen = new Set<string>();
  const queue = ENTRY_GLOBS.flatMap((pattern) => globSync(pattern, { cwd: ROOT })).map((file) => path.join(ROOT, file));
  const enqueue = (file: string): void => {
    if (/\.(?:ts|tsx|mts|js|mjs)$/.test(file) && !file.startsWith(TAURI_ONLY) && !seen.has(file)) queue.push(file);
  };
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || seen.has(file)) continue;
    seen.add(file);
    const { specifiers, workerUrls } = moduleSpecifiers(file);
    for (const url of workerUrls) if (url.startsWith('.')) enqueue(path.resolve(path.dirname(file), url));
    for (const specifier of specifiers) {
      if (specifier === '#brand') enqueue(path.join(ROOT, 'brand/brand.config.ts'));
      else if (specifier.startsWith('.')) enqueue(path.resolve(path.dirname(file), specifier));
      else if (kitFile(specifier) !== undefined) enqueue(kitFile(specifier) ?? '');
      else if (!NOT_DEPENDENCIES.test(specifier) && !bare.has(specifier))
        bare.set(specifier, path.relative(ROOT, file));
    }
  }
  return bare;
}

describe('BROWSER_DEPS', () => {
  const reachable = reachableBareImports();

  it('lists every bare module a browser run loads', () => {
    // Sanity: the walk reaches the app, its workers and the harness.
    for (const known of ['react', 'react-virtuoso', 'unified', 'zod', 'vitest-browser-react']) {
      expect(reachable.has(known), known).toBe(true);
    }
    const listed = new Set<string>(BROWSER_DEPS);
    const missing = [...reachable].filter(([specifier]) => !listed.has(specifier)).map(([s, from]) => `${s} (${from})`);
    expect(missing, 'add these to tests/setup/browser-deps.ts').toEqual([]);
  });

  it('lists every @base-ui/react part the UI library imports (a new component brings new parts)', () => {
    const listed = new Set<string>(BROWSER_DEPS);
    const missing = globSync('packages/{ui,chat-ui}/src/**/*.{ts,tsx}', { cwd: ROOT }).flatMap((file) =>
      moduleSpecifiers(path.join(ROOT, file))
        .specifiers.filter((specifier) => specifier.startsWith('@base-ui/react/') && !listed.has(specifier))
        .map((specifier) => `'${specifier}', (imported by ${file})`),
    );
    expect(
      missing,
      'add these to BROWSER_DEPS in tests/setup/browser-deps.ts, above its `// @gen:browser-deps-base-ui` anchor',
    ).toEqual([]);
  });

  it('lists nothing a browser run does not load (except the JSX runtimes the React plugin injects)', () => {
    const injected = new Set(['react/jsx-runtime', 'react/jsx-dev-runtime']);
    expect(BROWSER_DEPS.filter((dep) => !reachable.has(dep) && !injected.has(dep))).toEqual([]);
  });
});
