/**
 * Safety nets for the removers: after a removal is planned (and before anything is written), find code that would
 * still import a deleted file or name a removed id. Either is a compile error waiting to happen, so the remover
 * aborts and lists the lines instead of leaving the tree broken.
 */
import path from 'node:path';
import type { Plan } from './plan.ts';

/**
 * Where code lives (what typecheck, lint and the tests cover). `server` is the reference backend: `tsc -b` builds it,
 * and its tests import the app's own modules (the Code tab's workspace backend, its composer).
 */
export const CODE_DIRS = ['src', 'tests', 'config', 'scripts', 'tools', 'brand', 'server'] as const;
export const isCode = (rel: string): boolean => /\.(?:ts|tsx|mts|js|mjs)$/.test(rel) && !rel.includes('/fixtures/');

const COMMENT = /^\s*(?:\/\/|\/?\*)/;
const SPECIFIER = /(?:from\s+|import\s*\(\s*|import\s+)'(\.{1,2}\/[^']+)'/g;

/** `file: imports 'specifier'` for every relative import that resolves into something the plan deletes. */
export function danglingImports(plan: Plan): string[] {
  const out: string[] = [];
  for (const file of plan.files(CODE_DIRS, isCode)) {
    const text = plan.read(file);
    for (const match of text.matchAll(SPECIFIER)) {
      const specifier = match[1] ?? '';
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
      if (plan.deletes(target)) out.push(`${file}: imports '${specifier}'`);
    }
  }
  return out;
}

/** `file:line: text` for every line of remaining code matching one of `patterns`. */
export function references(
  plan: Plan,
  patterns: readonly RegExp[],
  skip: (rel: string) => boolean = () => false,
): string[] {
  const out: string[] = [];
  for (const file of plan.files(CODE_DIRS, isCode)) {
    if (skip(file) || file.startsWith('scripts/gen/')) continue;
    plan
      .read(file)
      .split('\n')
      .forEach((line, index) => {
        if (COMMENT.test(line)) return; // Doc comments may mention anything (they compile).
        if (patterns.some((pattern) => pattern.test(line))) out.push(`${file}:${String(index + 1)}: ${line.trim()}`);
      });
  }
  return out;
}
