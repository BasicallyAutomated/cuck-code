/**
 * package.json `sideEffects` tells the bundler which of our modules do something when they are merely imported.
 * Every other module is "side-effect free": the bundler drops it when nothing it exports is used, which is what
 * lets each lazy route carry only the library components it renders (without the field, every module the
 * packages/ui/src barrel re-exports landed in the entry chunk).
 *
 * The price is that a module with a top-level effect (a statement that runs on import: a call, an `if`, a bare
 * `import 'x'`) silently disappears from production when nobody uses its exports. This test finds every such
 * module in src/ and fails unless the field lists it; and it fails on a listed module that no longer has one.
 * Top-level `const x = new Intl.…()` and similar initializers are not effects here: dropping them with their
 * unused module is harmless.
 */
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PATTERNS = (JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { sideEffects: string[] })
  .sideEffects;

/** Bundler semantics: a pattern without a slash matches the file name anywhere; otherwise the path from the root. */
function listed(file: string): boolean {
  return PATTERNS.some((pattern) =>
    pattern.includes('/')
      ? path.matchesGlob(file, pattern.replace(/^\.\//, ''))
      : path.matchesGlob(path.basename(file), pattern),
  );
}

/**
 * Modules with a top-level effect that production may drop on purpose (path → why). Keep this list short.
 */
const MAY_DROP: Readonly<Record<string, string>> = {
  // Its tokens import serves dev and the browser tests; production declares the layer order in layers.css (the
  // first stylesheet of index.html), and listing the barrel would pull the whole library into the entry.
  'packages/ui/src/index.ts': 'layer-order guard for dev and browser tests',
};

function isDeclaration(statement: ts.Statement): boolean {
  if (ts.isImportDeclaration(statement)) return statement.importClause !== undefined;
  return (
    ts.isExportDeclaration(statement) ||
    ts.isExportAssignment(statement) ||
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isEnumDeclaration(statement) ||
    ts.isModuleDeclaration(statement) ||
    ts.isVariableStatement(statement) ||
    ts.isEmptyStatement(statement)
  );
}

/** The first top-level statement that runs for its effect, if any (as source text, for the message). */
function topLevelEffect(file: string): string | undefined {
  const text = readFileSync(path.join(ROOT, file), 'utf8');
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const effect = source.statements.find((statement) => !isDeclaration(statement));
  return effect?.getText(source).split('\n')[0];
}

const SOURCES = globSync('src/**/*.{ts,tsx}', { cwd: ROOT })
  .map((file) => file.split(path.sep).join('/'))
  .filter((file) => !/\.(?:test|browser\.test)\.tsx?$/.test(file) && !file.endsWith('.d.ts'))
  .sort();

describe('package.json sideEffects', () => {
  it('lists every src module with a top-level effect', () => {
    const missing = SOURCES.flatMap((file) => {
      const effect = topLevelEffect(file);
      return effect !== undefined && !listed(file) && MAY_DROP[file] === undefined ? [`${file}: ${effect}`] : [];
    });
    expect(missing, 'add these to "sideEffects" in package.json, or move the effect into a function').toEqual([]);
  });

  it('lists no src module without one (a stale entry keeps dead code in the bundle)', () => {
    // Worker entry points run on load by definition (`const server = createRpcServer(self, …)` is their effect).
    const stale = SOURCES.filter(
      (file) => listed(file) && !file.endsWith('.worker.ts') && topLevelEffect(file) === undefined,
    );
    expect(stale).toEqual([]);
  });

  it('never lists a module that may be dropped', () => {
    expect(Object.keys(MAY_DROP).filter(listed)).toEqual([]);
  });

  it('keeps every stylesheet', () => {
    expect(listed('packages/ui/src/styles/index.css')).toBe(true);
    expect(listed('packages/ui/src/Button/Button.module.css')).toBe(true);
  });
});
