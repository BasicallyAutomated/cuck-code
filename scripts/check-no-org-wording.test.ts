import { describe, expect, it } from 'vitest';
import { check, findingsIn } from './check-no-org-wording.ts';

describe('check-no-org-wording', () => {
  it('passes on the real tree', () => {
    expect(check()).toEqual([]);
  });
  it('negative control: a reintroduced string fails', () => {
    expect(findingsIn("const a = 'Only the organisation’s managers can promote.';", 'x')).toHaveLength(1);
    expect(findingsIn("const a = 'organization';", 'x')).toHaveLength(0);
  });
  it('negative control: a reintroduced copy key fails', () => {
    const read = (p: string): string => (p.endsWith('en/code.ts') ? "scopeOrg: 'This organisation'," : '');
    expect(check(read, () => true).length).toBeGreaterThan(0);
  });
  it('skips the files of a feature the tree no longer ships, and only those', () => {
    const gone = (p: string): boolean => !p.endsWith('/code.ts') && !p.endsWith('/approvals.mock.ts');
    expect(check(() => '', gone, ['chat', 'lab'])).toEqual([]);
    // negative control: the same files missing while their features ship are findings
    expect(check(() => '', gone, ['chat', 'lab', 'code', 'approvals'])).toHaveLength(7);
    // negative control: a missing file no feature owns is a finding whatever ships
    expect(
      check(
        () => '',
        (p) => !p.endsWith('/moderation.ts'),
        [],
      ),
    ).toHaveLength(3);
  });
});
