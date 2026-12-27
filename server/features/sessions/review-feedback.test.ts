/** What the agent is told of a partly accepted edit (./review-feedback.ts): examples, then properties over any diff. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyHunks, diffHunks } from '../../../packages/tool-host/src/lib/diff.ts';
import type { FileEditHunk } from '../../../src/api/contract/index.ts';
import { reviewFeedback } from './review-feedback.ts';

const decided = (before: string, after: string, accept: (index: number) => boolean): FileEditHunk[] =>
  diffHunks(before, after).map((hunk, index) => ({
    ...hunk,
    index,
    decision: accept(index) ? 'accepted' : 'rejected',
  }));

const text = (lines: readonly string[]): string => (lines.length === 0 ? '' : `${lines.join('\n')}\n`);

describe('reviewFeedback', () => {
  it('null for an edit accepted whole with no note; a note on an accepted hunk is still told', () => {
    const hunks = decided('a\nb\n', 'a\nB\n', () => true);
    expect(reviewFeedback('f', hunks, new Map())).toBeNull();
    expect(reviewFeedback('f', hunks, new Map([[0, 'fine, but rename it later']]))).toContain(
      "Accepted (written), at line 2 of f as it is now:\n  -b\n  +B\n  The person's note: fine, but rename it later",
    );
  });

  it('a long hunk shows its first changed lines and how many more', () => {
    const before = text(Array.from({ length: 30 }, (_, index) => `old ${String(index)}`));
    const after = text(Array.from({ length: 30 }, (_, index) => `new ${String(index)}`));
    const told =
      reviewFeedback(
        'f',
        decided(before, after, () => false),
        new Map(),
      ) ?? '';
    expect(told).toContain('at lines 1-30 of f');
    expect(told).toContain('(52 more changed lines)');
  });

  it('property: told iff some hunk is rejected or noted; the count; each rejected hunk where it is on disk now', () => {
    const line = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f');
    fc.assert(
      fc.property(
        fc.array(line, { maxLength: 40 }),
        fc.array(line, { maxLength: 40 }),
        fc.func(fc.boolean()),
        (beforeLines, afterLines, accepts) => {
          const before = text(beforeLines);
          const hunks = decided(before, text(afterLines), (index) => accepts(index));
          const told = reviewFeedback('f', hunks, new Map());
          const accepted = hunks.filter((hunk) => hunk.decision === 'accepted');
          if (accepted.length === hunks.length) {
            expect(told).toBeNull();
            return;
          }
          expect(told).not.toBeNull();
          if (accepted.length > 0)
            expect(told).toContain(`accepted ${String(accepted.length)} of ${String(hunks.length)}`);
          else expect(told).toContain('nothing was written');
          // The file as written: only the accepted hunks. Each rejected hunk's removed lines are still there, within the
          // lines it names, its last one at the end of them.
          const disk = (applyHunks(before, accepted) ?? '').split('\n');
          const places = [...(told ?? '').matchAll(/^Rejected \(not written\), at lines? (\d+)(?:-(\d+))?/gm)].map(
            (match) => ({ start: Number(match[1]), end: Number(match[2] ?? match[1]) }),
          );
          const rejected = hunks.filter((hunk) => hunk.decision === 'rejected');
          expect(places).toHaveLength(Math.min(rejected.length, 12));
          rejected.slice(0, 12).forEach((hunk, at) => {
            const removed = hunk.lines.filter((entry) => entry.startsWith('-')).map((entry) => entry.slice(1));
            if (removed.length === 0) return;
            const place = places[at];
            if (place === undefined) throw new Error(`no place told for rejected hunk ${String(at)}`);
            const { start, end } = place;
            expect(end - start + 1).toBeGreaterThanOrEqual(removed.length);
            expect(disk[end - 1]).toBe(removed.at(-1));
            expect(disk.slice(start - 1, end)).toEqual(expect.arrayContaining(removed));
          });
        },
      ),
    );
  });
});
