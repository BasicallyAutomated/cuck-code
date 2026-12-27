/**
 * react-virtuoso comes from packages/react-virtuoso (A2.19): upstream 4.18.16 plus `cancelScrollToIndex()`, shipped as a
 * package so a published @cuckcode/ui carries the fix instead of asking each host for a pnpm patch. This pins the
 * three ways that can silently break: the specifier stops resolving to the fork, a bump drops the method, or a
 * `patches/` directory creeps back.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const require = createRequire(path.join(ROOT, 'packages/ui/package.json'));

describe('react-virtuoso fork', () => {
  it('is what @cuckcode/ui resolves for "react-virtuoso"', () => {
    const resolved = realpathSync(require.resolve('react-virtuoso'));
    expect(resolved).toBe(realpathSync(path.join(ROOT, 'packages/react-virtuoso/lib/index.cjs')));
  });

  it('carries the one change, in the types and in both builds', () => {
    const lib = (file: string) => readFileSync(path.join(ROOT, 'packages/react-virtuoso/lib', file), 'utf8');
    expect(lib('index.d.ts')).toMatch(/cancelScrollToIndex\(\): void;/);
    expect(lib('index.mjs')).toContain('cancelScrollToIndex');
    expect(lib('index.cjs')).toContain('cancelScrollToIndex');
  });

  it('is declared by the kit that needs it, as the workspace alias', () => {
    const ui = JSON.parse(readFileSync(path.join(ROOT, 'packages/ui/package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(ui.dependencies?.['react-virtuoso']).toBe('workspace:@cuckcode/react-virtuoso@*');
  });

  it('leaves no pnpm patch behind', () => {
    expect(existsSync(path.join(ROOT, 'patches'))).toBe(false);
    expect(readFileSync(path.join(ROOT, 'pnpm-workspace.yaml'), 'utf8')).not.toMatch(/^patchedDependencies:/m);
  });
});
