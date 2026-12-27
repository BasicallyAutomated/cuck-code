/**
 * AR.5: the engine bundle list (scripts/native/engine/bundle-list.json) holds every file `node server/main.ts` loads. Node runs the sources
 * directly, so a module the image does not copy is found only when the container boots, and it has happened twice:
 * the first compose proof found runner/src and four workspace packages missing, and the integ-w2 head imported
 * @cuckcode/agent-runtime the image did not ship (`ERR_MODULE_NOT_FOUND` at boot, compose-proof.sh never healthy).
 *
 * The walk follows what Node loads from server/main.ts: static imports and re-exports (type-only ones are erased by
 * type stripping, so they load nothing), literal dynamic `import()`, the workspace packages through their
 * package.json `exports`, `#brand` through the importing package's `imports`, and the migration folders named by
 * `new URL('./…/', import.meta.url)`. Every file reached must sit under a COPY of the runtime stage, every workspace
 * package must be linked into node_modules/@cuckcode, and every third-party package must be one the deps stage
 * installs. Negative controls: the same check over a list with a package's lines removed reports it.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const BUNDLE = JSON.parse(
  readFileSync(path.join(ROOT, 'scripts/native/engine/bundle-list.json'), 'utf8'),
) as BundleLayout;
const WORKSPACE = '@cuckcode/';
/** Third-party packages the runtime stage gets without the server's own install: zod is linked at the root. */
const LINKED_AT_ROOT = new Set(['zod']);
/**
 * Packages the server loads only when they are there, and works without: each with why it is not installed. The image
 * ships none of them on purpose (A4.5: the matrix shooter offers no browsers without Playwright, so the server host
 * takes no cell and a matrix says the cell is unplaced; a browser install is a host's choice, not the image's).
 */
const OPTIONAL_AT_RUNTIME = new Map([
  ['playwright', 'server/features/test-matrices/shooter.ts: `import()` caught, no browsers without it'],
]);

interface BundleLayout {
  readonly sources: readonly string[];
  readonly manifests: readonly string[];
  readonly workspacePackages: readonly string[];
}

interface Reached {
  /** Repository files Node loads (or reads, for migrations), relative to the root. */
  readonly files: Set<string>;
  /** Workspace package names (without the scope) a file imports. */
  readonly workspace: Map<string, string>;
  /** Third-party package names, each with one importer. */
  readonly thirdParty: Map<string, string>;
}

function moduleRefs(file: string): { readonly specifiers: string[]; readonly dirs: string[] } {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const specifiers: string[] = [];
  const dirs: string[] = [];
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
      node.arguments[0].text.startsWith('.') &&
      node.arguments[1]?.getText(source) === 'import.meta.url'
    ) {
      dirs.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { specifiers, dirs };
}

/** The package.json that owns a file (the nearest one above it). */
function owningManifest(file: string): string {
  let dir = path.dirname(file);
  while (!existsSync(path.join(dir, 'package.json'))) dir = path.dirname(dir);
  return path.join(dir, 'package.json');
}

function workspaceFile(specifier: string): string {
  const [name = '', ...rest] = specifier.slice(WORKSPACE.length).split('/');
  const dir = path.join(ROOT, 'packages', name);
  const exports = (
    JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { exports: Record<string, string> }
  ).exports;
  const subpath = rest.length === 0 ? '.' : `./${rest.join('/')}`;
  const direct = exports[subpath];
  if (direct !== undefined) return path.join(dir, direct);
  const wildcard = Object.entries(exports).find(([key]) => key.endsWith('/*') && subpath.startsWith(key.slice(0, -1)));
  if (wildcard === undefined) throw new Error(`${specifier}: not in packages/${name}/package.json exports`);
  return path.join(dir, wildcard[1].replace('*', subpath.slice(wildcard[0].length - 1)));
}

function reach(entry: string): Reached {
  const files = new Set<string>();
  const workspace = new Map<string, string>();
  const thirdParty = new Map<string, string>();
  const queue = [path.join(ROOT, entry)];
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined) continue;
    const rel = path.relative(ROOT, file);
    if (files.has(rel)) continue;
    files.add(rel);
    if (!/\.(?:ts|mts|js|mjs)$/.test(file)) continue;
    const { specifiers, dirs } = moduleRefs(file);
    for (const dir of dirs) {
      const abs = path.resolve(path.dirname(file), dir);
      if (existsSync(abs) && statSync(abs).isDirectory()) files.add(path.relative(ROOT, abs) + path.sep);
    }
    for (const specifier of specifiers) {
      if (specifier.startsWith('.')) queue.push(path.resolve(path.dirname(file), specifier));
      else if (specifier.startsWith('#')) {
        const manifest = owningManifest(file);
        const imports = (JSON.parse(readFileSync(manifest, 'utf8')) as { imports?: Record<string, string> }).imports;
        const target = imports?.[specifier];
        if (target === undefined) throw new Error(`${specifier} (${rel}): not in ${path.relative(ROOT, manifest)}`);
        queue.push(path.resolve(path.dirname(manifest), target));
      } else if (specifier.startsWith(WORKSPACE)) {
        const name = specifier.slice(WORKSPACE.length).split('/')[0] ?? '';
        if (!workspace.has(name)) workspace.set(name, rel);
        queue.push(workspaceFile(specifier));
      } else if (!specifier.startsWith('node:')) {
        const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
        if (name !== undefined && !thirdParty.has(name)) thirdParty.set(name, rel);
      }
    }
  }
  return { files, workspace, thirdParty };
}

interface ImageLayout {
  /** COPY sources of the runtime stage (repository paths; a directory covers what is under it). */
  readonly copies: string[];
  /** The workspace packages linked into node_modules/@cuckcode. */
  readonly linked: Set<string>;
}

function imageLayout(bundle: BundleLayout): ImageLayout {
  return {
    copies: bundle.sources.map((source) => source.replace(/^\.\/|\/$/g, '')),
    linked: new Set(bundle.workspacePackages),
  };
}

/** What `node server/main.ts` would not find in an image built from this list. */
function missingFromImage(bundle: BundleLayout, reached: Reached): string[] {
  const { copies, linked } = imageLayout(bundle);
  const covered = (rel: string): boolean =>
    copies.some((source) => source === '.' || rel === source || rel.startsWith(`${source}/`));
  const files = [...reached.files].filter((rel) => !covered(rel.replace(/\/$/, ''))).map((rel) => `file ${rel}`);
  const unlinked = [...reached.workspace]
    .filter(([name]) => !linked.has(name))
    .map(([name, from]) => `link ${WORKSPACE}${name} (imported by ${from})`);
  return [...files, ...unlinked];
}

describe('server image', () => {
  const reached = reach('server/main.ts');

  it('the walk reaches the server, the contract, the runner and the workspace packages', () => {
    for (const known of ['server/core/app.ts', 'server/core/db/migrations/']) {
      expect(reached.files.has(known), known).toBe(true);
    }
    for (const name of ['agent-runtime', 'memory', 'model-routing']) {
      expect(reached.workspace.has(name), name).toBe(true);
    }
    for (const dir of ['src/api/', 'runner/src/', 'packages/tool-host/src/']) {
      expect(
        [...reached.files].some((rel) => rel.startsWith(dir)),
        dir,
      ).toBe(true);
    }
  });

  it('copies every file the server loads and links every workspace package it imports', () => {
    expect(missingFromImage(BUNDLE, reached), 'add these to scripts/native/engine/bundle-list.json').toEqual([]);
  });

  it('installs every third-party package the server imports', () => {
    const manifest = JSON.parse(readFileSync(path.join(ROOT, 'server/package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const missing = [...reached.thirdParty]
      .filter(
        ([name]) => !(name in manifest.dependencies) && !LINKED_AT_ROOT.has(name) && !OPTIONAL_AT_RUNTIME.has(name),
      )
      .map(([name, from]) => `${name} (imported by ${from})`);
    expect(missing, "add these to server/package.json's dependencies").toEqual([]);
  });

  it('every package left out as optional is still one the server imports (no stale exemption)', () => {
    for (const name of OPTIONAL_AT_RUNTIME.keys()) expect(reached.thirdParty.has(name), name).toBe(true);
  });

  it('negative control: a workspace package the list does not ship is reported (the integ-w2 boot failure)', () => {
    const without: BundleLayout = {
      ...BUNDLE,
      sources: BUNDLE.sources.filter((source) => !source.startsWith('packages/agent-runtime')),
      workspacePackages: BUNDLE.workspacePackages.filter((name) => name !== 'agent-runtime'),
    };
    const missing = missingFromImage(without, reached);
    expect(missing.some((entry) => entry.startsWith('file packages/agent-runtime/src/'))).toBe(true);
    expect(missing.some((entry) => entry.startsWith(`link ${WORKSPACE}agent-runtime `))).toBe(true);
  });

  it('negative control: sources outside the packages (runner/src) the list does not ship are reported', () => {
    const without: BundleLayout = { ...BUNDLE, sources: BUNDLE.sources.filter((source) => source !== 'runner/src') };
    expect(missingFromImage(without, reached).some((entry) => entry.startsWith('file runner/src/'))).toBe(true);
  });
});
