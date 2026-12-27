/** The kits' copy of the app types they name: current on disk, type-only, self-contained, and refusing what it can't copy. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { KIT_CONTRACT_TYPES, OUTPUT, renderKitContract } from './kit-contract-types.ts';
import { REPO_ROOT } from './lib/paths.ts';

describe('renderKitContract', () => {
  const text = renderKitContract();

  it('is what packages/ui ships (run pnpm kit-contract after a contract change)', () => {
    expect(readFileSync(path.join(REPO_ROOT, OUTPUT), 'utf8')).toBe(text);
  });

  it('declares no value: only types, imports of types and type re-exports', () => {
    expect(text).not.toMatch(/^\s*(export\s+)?(declare\s+)?(const|let|var|function|class|enum)\s/m);
    expect(text).not.toMatch(/\btypeof\s+[A-Z_]/);
    for (const line of text.split('\n').filter((l) => /^(import|export)\b/.test(l))) {
      expect(line).toMatch(/^(import type |export type |export interface )/);
    }
  });

  it('imports only files inside @cuckcode/ui', () => {
    const dir = path.dirname(path.join(REPO_ROOT, OUTPUT));
    const kit = path.join(REPO_ROOT, 'packages/ui/src') + path.sep;
    const specs = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');
    expect(specs.length).toBeGreaterThan(0);
    for (const spec of specs) {
      const target = path.resolve(dir, spec);
      expect(target.startsWith(kit), spec).toBe(true);
      expect(existsSync(target), spec).toBe(true);
    }
  });

  it('exports every name the kits import', () => {
    for (const name of Object.values(KIT_CONTRACT_TYPES).flat()) {
      expect(text, name).toMatch(new RegExp(`(export (type|interface) ${name}\\b|export type \\{[^}]*\\b${name}\\b)`));
    }
  });

  it('negative controls: a name the source does not export, and a value, are refused', () => {
    expect(() => renderKitContract(REPO_ROOT, { 'src/api/contract/index.ts': ['NoSuchContractType'] })).toThrow(
      /exports no NoSuchContractType/,
    );
    expect(() => renderKitContract(REPO_ROOT, { 'src/api/contract/index.ts': ['API_ERROR_CODES'] })).toThrow(
      /not a type/,
    );
  });
});
