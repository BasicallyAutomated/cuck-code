/**
 * The `host-react` rule of the portability check: a package that renders on a host's React may not import a React
 * API the OLDEST supported host React lacks.
 *
 * The kits render on the host's React, never their own (check.ts `react-copies`). The oldest host is AutoHUB: its
 * plugin pages run on Next 15.5's compiled React, a 19.2 canary (19.2.0-canary-0bdb9206-20250818) that has none of
 * the names below. A direct `import { useEffectEvent } from 'react'` built and passed every test here (React 19.3)
 * and threw "(0, useEffectEvent) is not a function" in AutoHUB's first drag handler (2026-11-22). The list is that
 * React's exports diffed against ours; widen it when a host's React is older, shrink it when the oldest host moves.
 *
 * Source is scanned, not the bundle: the bundle reads React through a CJS interop object, where a missing name is
 * just an `undefined` property. Tests are left out (they run on our React, not a host's), and so are the portable
 * stand-ins themselves (`PORTABLE_STAND_INS`), which read the namespace on purpose.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';

/** A React API the oldest host lacks, and where a host-run package gets it instead (null: nowhere yet, don't use it). */
export const HOST_MISSING_REACT: ReadonlyMap<string, string | null> = new Map([
  ['useEffectEvent', 'packages/ui/src/lib/use-effect-event.ts (`useEffectEvent`, React’s own where the host has it)'],
  ['Activity', 'packages/ui/src/lib/activity.tsx (`Activity`, React’s own where the host has it)'],
  ['ViewTransition', null],
  ['addTransitionType', null],
]);

/** The files allowed to read those names off React: each picks the host's own when present, a stand-in otherwise. */
export const PORTABLE_STAND_INS: readonly string[] = [
  path.join(REPO_ROOT, 'packages/ui/src/lib/use-effect-event.ts'),
  path.join(REPO_ROOT, 'packages/ui/src/lib/activity.tsx'),
];

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const NOT_HOST_RUN = /\.(?:test|spec|browser\.test|stories)\.[cm]?[jt]sx?$|\.d\.ts$/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '__tests__', 'tests']);

/** `import … from 'react'` / `export … from 'react'`, with what sits between the keyword and `from`. */
const REACT_MODULE = /\b(import|export)\s+([^;]*?)\s+from\s+['"]react['"]/g;

function remedy(name: string): string {
  const where = HOST_MISSING_REACT.get(name);
  return where === null || where === undefined
    ? `\`${name}\` is missing on the oldest host React (AutoHUB, Next 15.5's React 19.2 canary) and has no portable stand-in: don't use it in a host-run package`
    : `\`${name}\` is missing on the oldest host React (AutoHUB, Next 15.5's React 19.2 canary): import it from ${where}`;
}

const lineOf = (code: string, index: number): number => code.slice(0, index).split('\n').length;

/** The findings in one source file: each host-missing name imported, re-exported or read off a React binding. */
export function scanHostReact(code: string, file: string): string[] {
  const findings: string[] = [];
  const bindings: string[] = [];
  for (const match of code.matchAll(REACT_MODULE)) {
    const clause = match[2] ?? '';
    // A type-only import or export is erased by the build: no runtime name reaches the host.
    if (/^type\s/.test(clause)) continue;
    const named = /\{([^}]*)\}/.exec(clause);
    for (const spec of (named?.[1] ?? '').split(',')) {
      // `{ type Activity }` is erased like `import type`; `{ useEffectEvent as onEvent }` still imports it.
      if (/^\s*type\s/.test(spec)) continue;
      const imported = spec.split(/\s+as\s+/)[0]?.trim();
      if (imported !== undefined && HOST_MISSING_REACT.has(imported)) {
        findings.push(`${file}:${String(lineOf(code, match.index))}: ${remedy(imported)}`);
      }
    }
    if (match[1] === 'import') {
      // `import React from 'react'`, `import * as React from 'react'`, `import React, { … } from 'react'`.
      const outside = clause.replace(/\{[^}]*\}/, '');
      for (const binding of outside.matchAll(/(?:\*\s*as\s+)?([A-Za-z_$][\w$]*)/g)) {
        if (binding[1] !== undefined && binding[1] !== 'as') bindings.push(binding[1]);
      }
    }
  }
  for (const binding of new Set(bindings)) {
    const escaped = binding.replace(/\$/g, '\\$');
    const member = new RegExp(`(?<![\\w$.])${escaped}\\s*\\.\\s*([A-Za-z_$][\\w$]*)`, 'g');
    for (const use of code.matchAll(member)) {
      const name = use[1] ?? '';
      if (HOST_MISSING_REACT.has(name)) findings.push(`${file}:${String(lineOf(code, use.index))}: ${remedy(name)}`);
    }
  }
  return findings;
}

/** Every host-run source file of a package (its folder, less tests, typings and build output). */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) out.push(...sourceFiles(full));
    } else if (SOURCE_FILE.test(entry.name) && !NOT_HOST_RUN.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** The `host-react` findings of one package folder. */
export function scanPackageHostReact(dir: string): string[] {
  return sourceFiles(dir)
    .filter((file) => !PORTABLE_STAND_INS.includes(file))
    .sort()
    .flatMap((file) => scanHostReact(readFileSync(file, 'utf8'), path.relative(REPO_ROOT, file)));
}
