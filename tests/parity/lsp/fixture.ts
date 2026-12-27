/**
 * The TypeScript project the language-server parity suite runs against (A5.4), and the language server it uses:
 * `typescript-language-server` from this repo's devDependencies, running this repo's own TypeScript (its tsserver
 * path is passed in, so the fixture needs no node_modules of its own). Positions below are 1-based, columns in
 * UTF-16 units, exactly as the protocol takes and gives them.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConformanceFixture } from '../../../packages/tool-host/conformance/fixture.ts';
import type { LanguageServerSpec } from '../../../packages/tool-host/src/lsp/index.ts';
import { typescriptServer } from '../../../packages/tool-host/src/node/index.ts';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const WINDOWS = process.platform === 'win32';

/** The language server binary (pnpm's shim) and the tsserver it runs. */
export const TS_LS_BIN = path.join(
  REPO_ROOT,
  'node_modules',
  '.bin',
  WINDOWS ? 'typescript-language-server.cmd' : 'typescript-language-server',
);
export const TSSERVER = path.join(REPO_ROOT, 'node_modules', 'typescript', 'lib', 'tsserver.js');

export const hasLanguageServer = (): boolean => existsSync(TS_LS_BIN) && existsSync(TSSERVER);

export function typescriptSpec(): LanguageServerSpec {
  return typescriptServer(TS_LS_BIN, TSSERVER);
}

/** The spec as the Rust host's `--lsp-server` flag takes it. */
export function typescriptSpecJson(): string {
  const spec = typescriptSpec();
  return JSON.stringify({
    id: spec.id,
    extensions: spec.extensions,
    command: spec.command,
    languageIds: spec.languageIds,
    initializationOptions: spec.initializationOptions,
  });
}

export const MATH_TS = [
  'export function add(a: number, b: number): number {',
  '  return a + b;',
  '}',
  '',
  'export const PI = 3.14;',
  '',
].join('\n');

export const MAIN_TS = [
  "import { add, PI } from './math';",
  '',
  'export function area(r: number): number {',
  '  return PI * r * r + add(0, 0);',
  '}',
  '',
  'export const total: number = add(1, 2);',
  'export const big = Math.max(1, 2);',
  '',
].join('\n');

/** `add(1, 2)` → `add(1, '2')`: a planted type error (TS2345) on line 7. */
export const MAIN_BROKEN_FROM = 'add(1, 2)';
export const MAIN_BROKEN_TO = "add(1, '2')";

/** Where things are in the fixture. */
export const AT = {
  /** `add` in `export function add` (math.ts). */
  addDeclaration: { path: 'src/math.ts', line: 1, column: 17 },
  /** `add` in `import { add, PI }` (main.ts). */
  addImport: { path: 'src/main.ts', line: 1, column: 10 },
  /** `add` in `+ add(0, 0)` (main.ts). */
  addInArea: { path: 'src/main.ts', line: 4, column: 23 },
  /** `add` in `= add(1, 2)` (main.ts). */
  addInTotal: { path: 'src/main.ts', line: 7, column: 30 },
  /** `total` (main.ts). */
  total: { path: 'src/main.ts', line: 7, column: 14 },
  /** `max` in `Math.max` (main.ts): defined in TypeScript's own lib, outside the project. */
  mathMax: { path: 'src/main.ts', line: 8, column: 25 },
} as const;

export function lspFixture(): ConformanceFixture {
  return {
    files: {
      'tsconfig.json': `${JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'Bundler',
            noEmit: true,
            types: [],
          },
          include: ['src'],
        },
        null,
        2,
      )}\n`,
      'src/math.ts': MATH_TS,
      'src/main.ts': MAIN_TS,
      // A protected source file (the hosts are given `src/private*.ts` to protect): the lsp tools refuse it too.
      'src/private.ts': 'export const hidden = 1;\n',
      'README.md': '# Fixture\n',
    },
    // A source file inside the project whose target is outside it: never read, never handed to a server.
    symlinks: { 'src/escape.ts': { outside: 'secret.ts' } },
    outside: { 'secret.ts': 'export const secret = 42;\n' },
    git: false,
  };
}
