/**
 * A config file (package.json) that a committed change moved away is not "its test settings changed" (2026-12-07:
 * brand/tools/package.json was git-mv'd into the archive, then flagged every turn with a `git checkout <base> -- <path>`
 * that would have resurrected the old path). The file at its new location is new, so it is not compared at all.
 */
import { describe, expect, it } from 'vitest';
import { protectedChanges } from './test-protect.ts';

const pkg = '{"name":"tools","scripts":{"test":"vitest run"}}\n';
const input = { own: new Set<string>(), approved: new Set<string>(), testTask: false };

describe('test protection: a moved config file', () => {
  it('a package.json that no longer exists at its old path is not flagged', () => {
    const findings = protectedChanges({
      ...input,
      changes: [
        { path: 'brand/tools/package.json', before: pkg, after: null },
        { path: 'Archive/2026-12 Identity studies/brand/tools/package.json', before: null, after: pkg },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('a package.json whose test script changed in place is still flagged', () => {
    const findings = protectedChanges({
      ...input,
      changes: [{ path: 'package.json', before: pkg, after: '{"name":"tools","scripts":{"test":"true"}}\n' }],
    });
    expect(findings.map((finding) => finding.what)).toEqual(['settings']);
  });
});

describe('test protection: a deleted config file', () => {
  it('a tox.ini with a [testenv] that is deleted outright is still flagged', () => {
    const findings = protectedChanges({
      ...input,
      changes: [{ path: 'tox.ini', before: '[testenv]\ncommands = pytest\n', after: null }],
    });
    expect(findings.map((finding) => `${finding.path}: ${finding.what}`)).toEqual(['tox.ini: settings']);
  });

  it('a package.json with a test script that is deleted outright is still flagged', () => {
    const findings = protectedChanges({ ...input, changes: [{ path: 'package.json', before: pkg, after: null }] });
    expect(findings.map((finding) => finding.what)).toEqual(['settings']);
  });

  it('a move whose new copy has different test settings is flagged', () => {
    const findings = protectedChanges({
      ...input,
      changes: [
        { path: 'a/package.json', before: pkg, after: null },
        { path: 'b/package.json', before: null, after: '{"name":"tools","scripts":{"test":"true"}}\n' },
      ],
    });
    expect(findings.map((finding) => finding.path)).toEqual(['a/package.json']);
  });
});
