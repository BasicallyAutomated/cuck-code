/**
 * What a tree's package manifests say about running its tests: the nearest package of a file, the package manager,
 * and the runner a package names. Shared by the background test runs (./commands.ts) and the implicit definition of
 * done (../done-definitions/default.ts), so both pick a file's runner the same way.
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export const quote = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`;
export const quoteFiles = (list: readonly string[]): string => list.map(quote).join(' ');

export async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

export const exists = async (file: string): Promise<boolean> => (await stat(file).catch(() => null)) !== null;

export interface PackageJson {
  readonly scripts?: Readonly<Record<string, string>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

export async function packageJson(root: string, dir: string): Promise<PackageJson | null> {
  const text = await readText(path.join(root, dir, 'package.json'));
  if (text === null) return null;
  try {
    return JSON.parse(text) as PackageJson;
  } catch {
    return null;
  }
}

/** The folders from `file`'s own up to the root (`.`), nearest first. */
export function ancestors(file: string): string[] {
  const out: string[] = [];
  let dir = path.posix.dirname(file);
  for (;;) {
    out.push(dir);
    if (dir === '.' || dir === '/' || dir === '') break;
    dir = path.posix.dirname(dir);
  }
  return out;
}

export type PackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm';

export async function packageManager(root: string): Promise<PackageManager> {
  if (await exists(path.join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (await exists(path.join(root, 'yarn.lock'))) return 'yarn';
  if ((await exists(path.join(root, 'bun.lock'))) || (await exists(path.join(root, 'bun.lockb')))) return 'bun';
  return 'npm';
}

export type JsRunner = 'vitest' | 'jest' | 'mocha' | 'ava' | 'bun';

/** The JS/TS runner `dir`'s package (or the root's) names; null when it names none. */
export async function jsRunner(root: string, dir: string): Promise<JsRunner | null> {
  for (const at of [dir, '.']) {
    const pkg = await packageJson(root, at);
    if (pkg === null) continue;
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const test = pkg.scripts?.['test'] ?? '';
    if ('vitest' in deps || /\bvitest\b/.test(test)) return 'vitest';
    if ('jest' in deps || /\bjest\b/.test(test)) return 'jest';
    if ('mocha' in deps || /\bmocha\b/.test(test)) return 'mocha';
    if ('ava' in deps || /\bava\b/.test(test)) return 'ava';
    if (/\bbun test\b/.test(test)) return 'bun';
  }
  return null;
}

/** A test file Node's own runner runs as it is (it imports `node:test`; Node strips TypeScript, never JSX). */
export const NODE_TEST = /from\s+['"]node:test['"]|require\(\s*['"]node:test['"]\s*\)/;

/** The nearest folder of `file` with a package.json, root-relative (`.` at the top). */
export async function packageDirOf(root: string, file: string): Promise<string> {
  for (const dir of ancestors(file)) if ((await packageJson(root, dir)) !== null) return dir;
  return '.';
}
