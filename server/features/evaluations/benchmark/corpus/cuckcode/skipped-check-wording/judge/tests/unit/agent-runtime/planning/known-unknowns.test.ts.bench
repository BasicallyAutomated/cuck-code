/** A2.29: a finished task carries a known_unknowns part; empty is stated, never omitted. */
import {
  buildKnownUnknowns,
  emitKnownUnknowns,
  knownUnknownsSummary,
  type KnownUnknownsPartShape,
  type VerifierReport,
} from '@cuckcode/agent-runtime';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { KnownUnknownsPart } from '../../../../src/api/contract/index.ts';
import { plan } from './fixtures.ts';

const GREEN: VerifierReport = {
  checksRun: [{ name: 'unit', ok: true }],
  checksSkipped: [],
  changedPaths: ['src/a.ts', 'README.md'],
  coveredPaths: ['src/a.ts'],
};

describe('the part is the contract part', () => {
  it('is assignable to the contract shape', () => {
    expectTypeOf<KnownUnknownsPartShape>().toExtend<KnownUnknownsPart>();
  });
});

describe('what a finished task did not prove', () => {
  it('is empty and says so when every step is done, the verifier is green and every changed file is covered', () => {
    const finished = plan('approved', { ...plan().document, assumptions: [], knownUnknowns: [] });
    const done = { ...finished, progress: { s1: 'done', s2: 'done' } } as const;
    const part = buildKnownUnknowns({ id: 'ku', plan: done, verifier: GREEN });
    expect(part).toEqual({ type: 'known_unknowns', id: 'ku', items: [] });
    expect(knownUnknownsSummary(part)).toMatch(/^Nothing left unverified/);
  });

  it("lists the plan's assumptions and open items, unfinished steps, failed or skipped checks and untested files", () => {
    const part = buildKnownUnknowns({
      id: 'ku',
      plan: plan('approved'),
      verifier: {
        checksRun: [{ name: 'lint', ok: false }],
        checksSkipped: [{ name: 'windows', reason: 'no Windows machine' }],
        changedPaths: ['src/a.ts', 'src/b.ts'],
        coveredPaths: ['src/a.ts'],
      },
      assumptions: ['the clock is UTC'],
      openQuestions: ['ship behind a flag?'],
    });
    const byKind = (kind: string) => part.items.filter((item) => item.kind === kind).map((item) => item.text);
    expect(byKind('assumption')).toEqual(expect.arrayContaining(['no caller passes NaN', 'the clock is UTC']));
    expect(byKind('open_question')).toEqual(expect.arrayContaining(['untested on Windows', 'ship behind a flag?']));
    expect(byKind('skipped').join('|')).toMatch(/step s1.*pending/);
    expect(byKind('skipped').join('|')).toContain('lint failed');
    expect(byKind('skipped').join('|')).toContain('windows skipped: no Windows machine');
    expect(part.items.filter((item) => item.kind === 'untested')).toMatchObject([{ path: 'src/b.ts' }]);
    expect(new Set(part.items.map((item) => item.id)).size).toBe(part.items.length);
  });

  it('with no verifier, says nothing was verified rather than staying quiet', () => {
    const part = buildKnownUnknowns({ id: 'ku', plan: null, verifier: null });
    expect(part.items.map((item) => item.text)).toEqual(['no verifier ran on this task']);
  });

  it('caps a long list of untested files and counts the rest', () => {
    const changed = Array.from({ length: 30 }, (_, i) => `src/f${String(i)}.ts`);
    const part = buildKnownUnknowns({
      id: 'ku',
      plan: null,
      verifier: { ...GREEN, changedPaths: changed, coveredPaths: [] },
    });
    expect(part.items.filter((item) => item.kind === 'untested')).toHaveLength(21);
    expect(part.items.at(-1)?.text).toContain('10 more');
  });

  it('emitKnownUnknowns always hands the transcript a part, even an empty one', () => {
    const seen: KnownUnknownsPartShape[] = [];
    emitKnownUnknowns((p) => seen.push(p), {
      id: 'k',
      plan: null,
      verifier: { ...GREEN, changedPaths: [], coveredPaths: [] },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.items).toEqual([]);
  });
});
