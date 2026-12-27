/**
 * The markdown client's entry module is part of the app's entry graph (app/services.ts imports it), so its
 * STATIC imports load and run on the UI thread — in dev without tree-shaking, too. The parser stack must
 * stay out of that graph: the in-process client reaches the engine only through a lazy import(), and the
 * worker is spawned by URL. (scripts/check-thread-boundaries.ts checks the production build; this checks
 * the source graph the dev server serves.)
 */
import { describe, expect, it } from 'vitest';

/** Every source module, as text (Vite reads them; the unit project has no Node APIs). */
const SOURCES: Readonly<Record<string, string>> = import.meta.glob(
  ['/src/**/*.{ts,tsx}', '/{config,brand}/**/*.ts', '/packages/*/src/**/*.{ts,tsx}'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
);
const ENTRY = '/src/app/markdown/index.ts';
/** Packages that run only in workers (as in scripts/check-thread-boundaries.ts), minus the adapter's runtime. */
const BANNED = [
  /^unified$/,
  /^remark-/,
  /^rehype-/,
  /^mdast-/,
  /^micromark/,
  /^lowlight$/,
  /^highlight\.js$/,
  /^remend$/,
];
const ALLOWED = new Set(['hast-util-to-jsx-runtime']);

/** `/a/b/c.ts` + `../d.ts` → `/a/d.ts`. */
function resolve(from: string, specifier: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** Value imports and re-exports of a module (type-only ones never load; dynamic import() is lazy). */
function staticImports(source: string): string[] {
  const out: string[] = [];
  // The clause before `from` holds no quote or semicolon, so a match never runs on into a later string that merely
  // contains ` from '…'` (sample code in the gallery's copy).
  const pattern = /^\s*(import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
  for (const match of source.matchAll(pattern)) {
    const [, , typeOnly, specifier] = match;
    if (typeOnly === undefined && specifier !== undefined) out.push(specifier);
  }
  return out;
}

function graph(entry: string): { readonly files: Set<string>; readonly packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || files.has(file)) continue;
    files.add(file);
    const source = SOURCES[file];
    if (source === undefined) throw new Error(`source not found: ${file}`);
    for (const specifier of staticImports(source)) {
      if (specifier.startsWith('.')) {
        const target = resolve(file, specifier);
        if (/\.tsx?$/.test(target)) queue.push(target);
      } else {
        packages.add(
          specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : (specifier.split('/')[0] ?? ''),
        );
      }
    }
  }
  return { files, packages };
}

describe('markdown client entry graph', () => {
  it('reaches no parser code on the main thread', () => {
    const { files, packages } = graph(ENTRY);
    expect(files).toContain('/src/app/markdown/inProcess.ts');
    expect(
      [...files].filter(
        (file) => file.startsWith('/src/workers/markdown/') && !/(protocol|delta|schema|group)\.ts$/.test(file),
      ),
    ).toEqual([]);
    const banned = [...packages].filter((name) => !ALLOWED.has(name) && BANNED.some((pattern) => pattern.test(name)));
    expect(banned).toEqual([]);
  });
});
