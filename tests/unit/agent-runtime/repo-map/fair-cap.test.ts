/**
 * The repo map represents the whole project when it has more files than the map reads (2026-12-02: the Cuck Code map's
 * 2,000 slots filled with `docs/` and `packages/` in path order, and `server/` and `src/` were never in it). The
 * listing goes past the host's 2,000-path glob cap, the data folder never takes a slot, every manifest is kept, and
 * every folder gets a fair share at every level.
 */
import { buildRepoIndex, inProcessToolHost, toolHostSource } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { fairSample } from '../../../../packages/agent-runtime/src/repo-map/select.ts';
import { createMemoryToolHost } from '../../../../packages/tool-host/src/memory/index.ts';

const SIGNAL = new AbortController().signal;
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

function project(): Record<string, string> {
  const files: Record<string, string> = { 'package.json': '{"name":"app"}', 'README.md': '# app' };
  for (const n of range(1_500)) files[`docs/page-${String(n).padStart(4, '0')}.md`] = '# page';
  for (const pkg of ['alpha', 'beta', 'gamma']) {
    files[`packages/${pkg}/package.json`] = `{"name":"@app/${pkg}"}`;
    for (const n of range(500)) files[`packages/${pkg}/src/f${String(n)}.ts`] = `export const f${String(n)} = 1;\n`;
  }
  for (const n of range(300)) files[`server/features/s${String(n)}.ts`] = 'export {};\n';
  for (const n of range(300)) files[`src/app/a${String(n)}.ts`] = 'export {};\n';
  for (const n of range(400)) files[`.cuckcode/knowledge/k${String(n)}.md`] = 'k';
  return files;
}

const topOf = (path: string): string => (path.includes('/') ? path.slice(0, path.indexOf('/')) : '(root)');

describe('repo map cap', () => {
  it('holds every folder of a project bigger than the cap, the small ones whole', async () => {
    const source = toolHostSource(inProcessToolHost(createMemoryToolHost({ files: project() })), {
      dataFolder: '.cuckcode',
    });
    const listed = (await source.list(SIGNAL)).map((entry) => entry.path);
    // Past the host's glob cap, the data folder left out.
    expect(listed).toHaveLength(2 + 1_500 + 3 * 501 + 600);

    const map = await buildRepoIndex(source, { now: 1, dataFolder: '.cuckcode' }, SIGNAL);
    const paths = map.files.map((file) => file.path);
    expect(paths).toHaveLength(2_000);
    const perTop = new Map<string, number>();
    for (const path of paths) perTop.set(topOf(path), (perTop.get(topOf(path)) ?? 0) + 1);
    // Root files and the two small folders whole; the two big ones share the rest (packages/ plus its 3 manifests).
    expect(Object.fromEntries(perTop)).toEqual({ '(root)': 2, server: 300, src: 300, docs: 698, packages: 700 });
    // Inside packages/, each package with its manifest, and the modules named by them.
    for (const pkg of ['alpha', 'beta', 'gamma']) {
      expect(paths).toContain(`packages/${pkg}/package.json`);
      expect(paths.filter((path) => path.startsWith(`packages/${pkg}/src/`)).length).toBeGreaterThan(200);
    }
    expect(map.modules.map((module) => module.id)).toEqual(
      expect.arrayContaining(['packages/alpha', 'packages/beta', 'packages/gamma', 'server/features', 'src/app']),
    );
  });

  it('shares fairly at every level and never goes over the cap', () => {
    const paths = [
      ...range(10).map((n) => `a/x${String(n)}`),
      ...range(10).map((n) => `b/one/y${String(n)}`),
      ...range(10).map((n) => `b/two/z${String(n)}`),
      'loose',
    ];
    const picked = fairSample(paths, 9);
    expect(picked).toHaveLength(9);
    expect(picked).toContain('loose');
    expect(picked.filter((path) => path.startsWith('a/'))).toHaveLength(4);
    expect(picked.filter((path) => path.startsWith('b/one/'))).toHaveLength(2);
    expect(picked.filter((path) => path.startsWith('b/two/'))).toHaveLength(2);
    expect(fairSample(paths, 100)).toEqual(paths);
    expect(fairSample(paths, 0)).toEqual([]);
  });
});
