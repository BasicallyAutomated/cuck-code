/**
 * A test the session created itself is its own at the turn's end whatever form its path was recorded in. Found
 * 2026-12-04 (one session): the edit tool wrote tests/unit/code/crew-section-fill.test.ts by its absolute path,
 * so the session's record held "/data/projects/Cuck Code/tests/unit/code/crew-section-fill.test.ts", while the turn's
 * end names files as git does (root-relative). Deleting that new file, as the message itself says to, was reported as
 * "deleted … Put them back" at every turn's end (a sent-back turn keeps its base, so the same finding came back).
 */
import { describe, expect, it } from 'vitest';
import { protectedChanges } from './test-protect.ts';

describe('test protection: the session’s own tests at the turn’s end', () => {
  it('a new test the session wrote by its absolute path and then deleted is not a finding', () => {
    const findings = protectedChanges({
      changes: [
        { path: 'tests/unit/code/crew-section-fill.test.ts', before: 'it("fills", () => {});\n', after: null },
        { path: 'tests/unit/code/existing.test.ts', before: 'it("stays", () => {});\n', after: null },
      ],
      own: new Set(['/data/projects/Cuck Code/tests/unit/code/crew-section-fill.test.ts']),
      approved: new Set(),
      testTask: false,
    });
    // The person's existing test is still protected; the session's own new one is not.
    expect(findings.map((finding) => `${finding.path}: ${finding.what}`)).toEqual([
      'tests/unit/code/existing.test.ts: deleted',
    ]);
  });
});
