/**
 * Touches that narrow (review finding on A5.39: a hub utility touched ~40 systems at 0.9, and name-only call
 * resolutions put files in unrelated systems' scopes). Pure: ./tag.ts › computeAssignments.
 *
 *  - guessed  a reference resolved by name only (unique-name, suffix, fuzzy) stays under the scope cut; a sure one
 *             (import map) is in scope (mutant: count guessed references like sure ones);
 *  - cap      a file imported by 15 systems is in the scope of its 12 strongest; the rest stay listed under the cut
 *             (mutant: no cap).
 */
import { describe, expect, it } from 'vitest';
import { computeAssignments, MAX_SCOPED_TOUCHES, UNDER_SCOPE, type TagInput, type TagSystem } from './tag.ts';
import { SCOPE_MIN_CONFIDENCE } from './tokens.ts';

const system = (key: string): TagSystem => ({
  id: `sys-${key}`,
  key,
  name: key,
  status: 'confirmed',
  parentId: null,
  aliases: [],
  rules: [{ kind: 'path-glob', pattern: `${key}/**`, role: 'home', source: 'detected' }],
});

const input = (over: Partial<TagInput>): TagInput => ({
  files: [],
  systems: [],
  imports: [],
  importSpecs: new Map(),
  references: [],
  docText: new Map(),
  commits: [],
  person: [],
  ...over,
});

describe('touches that narrow', () => {
  it('guessed: a name-only reference stays under the scope cut, a sure one is in scope', () => {
    const systems = [system('auth'), system('media'), system('shared')];
    const files = [
      { id: 'f-policy', path: 'shared/policy.ts', isDoc: false },
      { id: 'f-session', path: 'auth/session.ts', isDoc: false },
      { id: 'f-player', path: 'media/player.ts', isDoc: false },
    ];
    const out = computeAssignments(
      input({
        files,
        systems,
        references: [
          {
            fromSymbol: 's-issue',
            fromFile: 'f-session',
            toSymbol: 's-policy',
            toFile: 'f-policy',
            count: 1,
            confidence: 0.95,
          },
          {
            fromSymbol: 's-play',
            fromFile: 'f-player',
            toSymbol: 's-policy',
            toFile: 'f-policy',
            count: 3,
            confidence: 0.7,
          },
        ],
      }),
    );
    const touch = (file: string, key: string) =>
      out.find(
        (a) => a.itemType === 'file' && a.itemId === file && a.systemId === `sys-${key}` && a.role === 'touches',
      );
    expect(touch('f-policy', 'auth')?.confidence).toBeGreaterThanOrEqual(SCOPE_MIN_CONFIDENCE);
    expect(touch('f-policy', 'media')).toMatchObject({ confidence: UNDER_SCOPE });
    expect(touch('f-policy', 'media')?.evidence).toContain('resolved by name only');
  });

  it('cap: a file imported by 15 systems is in the scope of its 12 strongest only', () => {
    const keys = Array.from({ length: 15 }, (_, i) => `s${String(i).padStart(2, '0')}`);
    const systems = [system('core'), ...keys.map(system)];
    const files = [
      { id: 'f-dates', path: 'core/dates.ts', isDoc: false },
      ...keys.map((key) => ({ id: `f-${key}`, path: `${key}/a.ts`, isDoc: false })),
    ];
    // s00 imports it five times (strongest), the others once.
    const imports = keys.map((key, i) => ({ from: `f-${key}`, to: 'f-dates', count: 1 + (i < 3 ? 4 - i : 0) }));
    const out = computeAssignments(
      input({
        files,
        systems,
        imports: imports.flatMap((edge) => Array.from({ length: edge.count }, () => ({ ...edge, count: 1 }))),
      }),
    );
    const touches = out.filter((a) => a.itemId === 'f-dates' && a.role === 'touches');
    expect(touches).toHaveLength(15);
    const inScope = touches.filter((a) => a.confidence >= SCOPE_MIN_CONFIDENCE);
    expect(inScope).toHaveLength(MAX_SCOPED_TOUCHES);
    expect(inScope.map((a) => a.systemId)).toEqual(expect.arrayContaining(['sys-s00', 'sys-s01', 'sys-s02']));
    const under = touches.filter((a) => a.confidence < SCOPE_MIN_CONFIDENCE);
    expect(under).toHaveLength(3);
    expect(under[0]?.evidence).toContain('one of 15 systems it touches');
  });
});
