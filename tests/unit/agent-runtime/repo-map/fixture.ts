/** A fixture repo for the repo map, `/init` and the plan critic: two packages, a server module, Python and Rust files. */
import type { RepoFileEntry, RepoSource } from '@cuckcode/agent-runtime';

export const FIXTURE_FILES: Readonly<Record<string, string>> = {
  'package.json': JSON.stringify({
    name: 'fixture',
    scripts: { test: 'vitest', build: 'tsc', dev: 'vite', lint: 'eslint .' },
  }),
  'pnpm-lock.yaml': 'lockfileVersion: 9\n',
  'CLAUDE.md': '# Fixture\n\nNever edit generated files.\n',
  'packages/core/package.json': JSON.stringify({ name: '@fx/core' }),
  'packages/core/src/index.ts': [
    "export { clamp } from './util.ts';",
    'export function computeTotal(items: number[]): number {',
    '  return items.reduce((a, b) => a + b, 0);',
    '}',
    'export class Ledger {}',
    'export interface LedgerEntry { id: string }',
    'export type Money = number;',
    'const hidden = 1;',
    '',
  ].join('\n'),
  'packages/core/src/util.ts': 'export function clamp(v: number): number {\n  return v;\n}\n',
  'apps/web/package.json': JSON.stringify({ name: '@fx/web' }),
  'apps/web/CLAUDE.md': '# Web\n\nAll state goes through the store. Never fetch in a component.\n',
  'apps/web/src/main.ts':
    "import { computeTotal } from '@fx/core';\nimport { render } from './view.ts';\nrender(computeTotal([1]));\n",
  'apps/web/src/view.ts': 'export function render(n: number): string {\n  return String(n);\n}\n',
  'server/features/billing/index.ts': "import { Ledger } from '@fx/core';\nexport const ledger = new Ledger();\n",
  'server/features/billing/a.ts': 'export const a = 1;\n',
  'server/features/billing/b.ts': 'export const b = 1;\n',
  'server/features/billing/c.ts': 'export const c = 1;\n',
  'server/features/billing/d.ts': 'export const d = 1;\n',
  'server/features/audit/index.ts': "import { ledger } from '../billing/index.ts';\nexport const seen = ledger;\n",
  'tools/py/calc.py': 'def total(xs):\n    return sum(xs)\n\nclass Calc:\n    pass\n',
  'crates/engine/Cargo.toml': '[package]\nname = "engine"\n',
  'crates/engine/src/lib.rs': 'pub fn run() {}\npub struct Engine;\nfn private() {}\n',
  'src/gen/schema.generated.ts': '// generated\nexport const schema = {};\n',
  '.env': 'SECRET=hunter2\n',
  'keys/server.pem': '-----BEGIN PRIVATE KEY-----\n',
};

export interface CountingSource extends RepoSource {
  readonly reads: string[];
}

/** An in-memory source; `reads` records every path it was asked to read (a secret must never appear in it). */
export function fixtureSource(
  files: Readonly<Record<string, string>> = FIXTURE_FILES,
  mtimes: Readonly<Record<string, number>> = {},
): CountingSource {
  const reads: string[] = [];
  return {
    reads,
    list: () =>
      Promise.resolve(
        Object.entries(files).map(([path, text]): RepoFileEntry => ({
          path,
          size: text.length,
          mtimeMs: mtimes[path] ?? 1,
        })),
      ),
    read(path) {
      reads.push(path);
      return Promise.resolve(files[path] ?? null);
    },
  };
}

export const SIGNAL = new AbortController().signal;
