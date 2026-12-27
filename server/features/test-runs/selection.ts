/**
 * Targeted selection (A2.22; § Tests that never block the agent › Targeted first, the full gate at merge): from the
 * files a change touched, the test files that can reach one of them through the import graph. The graph is read from
 * the snapshot's own sources (static `import`/`export … from`, `import()` and `require()` with relative specifiers,
 * resolved like a bundler: the path itself, with a source extension, or its `index`).
 *
 * Conservative where it cannot tell: a changed file that is not a source (a lockfile, a config, a fixture nobody
 * imports by a relative path) selects EVERYTHING (`null`), because missing a test is worse than running one more.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const SKIP = ['node_modules', '.git', 'dist', 'build', 'coverage'] as const;
const SPECIFIER =
  /(?:import|export)\s[^'"`]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;

export const isTestFile = (file: string): boolean => TEST.test(file);

async function sources(root: string, dataFolder: string, dir = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
    if ((SKIP as readonly string[]).includes(entry.name) || entry.name === dataFolder) continue;
    const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await sources(root, dataFolder, rel)));
    else if (entry.isFile() && SOURCE.test(entry.name)) out.push(rel);
  }
  return out;
}

function resolveSpecifier(from: string, specifier: string, files: ReadonlySet<string>): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  const candidates = [
    base,
    ...EXTENSIONS.map((extension) => `${base}${extension}`),
    // `./a.js` written for `./a.ts` (TypeScript's NodeNext style).
    ...EXTENSIONS.map((extension) => base.replace(/\.[cm]?js$/, extension)),
    ...EXTENSIONS.map((extension) => `${base}/index${extension}`),
  ];
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

/** Each source file's imports (resolved, inside the tree). */
export async function importGraph(root: string, dataFolder: string): Promise<ReadonlyMap<string, readonly string[]>> {
  const files = await sources(root, dataFolder);
  const known = new Set(files);
  const graph = new Map<string, string[]>();
  for (const file of files) {
    const text = await readFile(path.join(root, file), 'utf8');
    const deps = new Set<string>();
    for (const match of text.matchAll(SPECIFIER)) {
      const specifier = match[1] ?? match[2] ?? match[3] ?? match[4];
      if (specifier === undefined) continue;
      const resolved = resolveSpecifier(file, specifier, known);
      if (resolved !== null) deps.add(resolved);
    }
    graph.set(file, [...deps]);
  }
  return graph;
}

/**
 * The test files affected by `changed` (root-relative), sorted; `null` means run everything. An empty `changed`
 * selects nothing (the cache answers an unchanged tree anyway).
 */
export function affectedTests(
  graph: ReadonlyMap<string, readonly string[]>,
  changed: readonly string[],
): string[] | null {
  const changedSet = new Set(changed);
  for (const file of changedSet) {
    // A deleted source has no node; its importers still name it in their (stale) edges, so it is fine to look for.
    if (!graph.has(file) && !SOURCE.test(file)) return null;
  }
  const reaches = new Map<string, boolean>();
  const visit = (file: string, seen: Set<string>): boolean => {
    const known = reaches.get(file);
    if (known !== undefined) return known;
    if (changedSet.has(file)) return true;
    if (seen.has(file)) return false;
    seen.add(file);
    const hit = (graph.get(file) ?? []).some((dep) => visit(dep, seen));
    reaches.set(file, hit);
    return hit;
  };
  const out = new Set<string>();
  for (const file of changedSet) if (isTestFile(file) && graph.has(file)) out.add(file);
  for (const file of graph.keys()) if (isTestFile(file) && visit(file, new Set())) out.add(file);
  return [...out].sort();
}
