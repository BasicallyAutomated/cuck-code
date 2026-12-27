/**
 * The Knowledge panel's pure helpers (src/features/code/views/knowledge/knowledge-index-model.ts): a system's rules
 * round-trip through the editor's lines (every kind and role), roots come from home path rules only, a hit's title
 * carries its lines, and a typed key is normalized as the server checks it.
 */
import { describe, expect, it } from 'vitest';
import {
  hitTitle,
  rootsOf,
  rulesToText,
  systemKeyOf,
  textToRules,
} from '../../../../src/features/code/views/knowledge/knowledge-index-model.ts';

describe('the Knowledge panel’s model', () => {
  it('rules round-trip through the editor’s lines', () => {
    const rules = [
      { kind: 'path-glob', pattern: 'apps/server/src/modules/launchsite/**', role: 'home' },
      { kind: 'path-glob', pattern: 'packages/shared/src/launch/**', role: 'touches' },
      { kind: 'name-pattern', pattern: 'sampleshop/api/{name}_routes.py', role: 'touches' },
      { kind: 'name-pattern', pattern: 'frontend/locales/{name}.json', role: 'home' },
      { kind: 'path-exclude', pattern: 'apps/server/src/modules/launchsite/legacy/**', role: 'home' },
      { kind: 'import-spec', pattern: '@autohub/launch*', role: 'touches' },
    ] as const;
    const text = rulesToText(rules);
    expect(text.split('\n')).toEqual([
      'apps/server/src/modules/launchsite/**',
      'touches packages/shared/src/launch/**',
      'touches sampleshop/api/{name}_routes.py',
      'frontend/locales/{name}.json',
      'not apps/server/src/modules/launchsite/legacy/**',
      'import @autohub/launch*',
    ]);
    expect(textToRules(`${text}\n\n   `)).toEqual(rules);
  });

  it('roots, a hit’s title and a typed key', () => {
    expect(
      rootsOf({
        rules: [
          { id: 'a', kind: 'path-glob', pattern: 'cutcor/**', role: 'home', source: 'detected' },
          { id: 'b', kind: 'path-glob', pattern: 'shared/x/**', role: 'touches', source: 'detected' },
          { id: 'c', kind: 'path-exclude', pattern: 'cutcor/old/**', role: 'home', source: 'person' },
        ],
      }),
    ).toEqual(['cutcor']);
    expect(hitTitle({ path: 'a.ts', document: null, startLine: 3, endLine: 9 })).toBe('a.ts:3-9');
    expect(hitTitle({ path: 'a.ts', document: null, startLine: 3, endLine: 3 })).toBe('a.ts:3');
    expect(hitTitle({ path: null, document: 'runbook.md', startLine: null, endLine: null })).toBe('runbook.md');
    expect(systemKeyOf('  Launch Site ')).toBe('launch-site');
    expect(systemKeyOf('executiveDirection')).toBe('executive-direction');
    expect(systemKeyOf('plugin:Tabletop')).toBe('plugin:tabletop');
  });
});
