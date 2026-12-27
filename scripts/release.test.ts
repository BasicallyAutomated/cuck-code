import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addChange,
  bumpVersion,
  CHANGELOG,
  CHANGELOG_MARKER,
  CHANGES_DIR,
  cutVersion,
  parseFragment,
  ReleaseError,
  sectionOf,
  setPackageVersion,
  tagProblems,
} from './release.ts';

const PACKAGE = '{\n  "name": "demo",\n  "version": "0.4.2",\n  "private": true\n}\n';
const LOG = `# Changelog\n\nIntro.\n\n${CHANGELOG_MARKER}\n\n## 0.4.2 — 2026-01-01\n\n### Fixes and improvements\n\n- Old fix.\n`;

describe('release', () => {
  let root = '';
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'release-'));
    writeFileSync(path.join(root, 'package.json'), PACKAGE);
    writeFileSync(path.join(root, CHANGELOG), LOG);
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('bumps semver', () => {
    expect(bumpVersion('0.4.2', 'patch')).toBe('0.4.3');
    expect(bumpVersion('0.4.2', 'minor')).toBe('0.5.0');
    expect(bumpVersion('0.4.2', 'major')).toBe('1.0.0');
    expect(() => bumpVersion('1.0', 'patch')).toThrow(ReleaseError);
  });

  it('writes a fragment per change, never overwriting one', () => {
    const first = addChange(root, 'minor', 'Search finds threads.', '2026-10-16');
    const second = addChange(root, 'minor', 'Search finds threads.', '2026-10-16');
    expect(first).toBe(`${CHANGES_DIR}/20261016-search-finds-threads.md`);
    expect(second).toBe(`${CHANGES_DIR}/20261016-search-finds-threads-2.md`);
    expect(parseFragment(first, readFileSync(path.join(root, first), 'utf8'))).toMatchObject({
      bump: 'minor',
      body: 'Search finds threads.',
    });
    expect(() => addChange(root, 'huge', 'x', '2026-10-16')).toThrow(/bump must be/);
    expect(() => addChange(root, 'patch', ' ', '2026-10-16')).toThrow(/summary/);
  });

  it('refuses a fragment without a valid bump or entry', () => {
    expect(() => parseFragment('a.md', 'no front matter')).toThrow(/front matter/);
    expect(() => parseFragment('a.md', '---\nbump: tiny\n---\n\nx\n')).toThrow(/bump must be/);
    expect(() => parseFragment('a.md', '---\nbump: patch\n---\n\n')).toThrow(/empty/);
  });

  it('cuts a release: largest bump, grouped section below the marker, fragments consumed', () => {
    addChange(root, 'patch', 'Fixed the jumpy scroll.', '2026-10-16');
    addChange(root, 'minor', 'Added pinned messages.\nThey stay on top.', '2026-10-16');
    writeFileSync(path.join(root, CHANGES_DIR, 'README.md'), '# not a fragment\n');
    const result = cutVersion(root, '2026-10-16', false);
    expect(result).toMatchObject({ from: '0.4.2', to: '0.5.0' });
    const log = readFileSync(path.join(root, CHANGELOG), 'utf8');
    expect(log.indexOf('## 0.5.0 — 2026-10-16')).toBeGreaterThan(log.indexOf(CHANGELOG_MARKER));
    expect(log.indexOf('## 0.5.0')).toBeLessThan(log.indexOf('## 0.4.2'));
    expect(sectionOf(log, '0.5.0')).toBe(
      [
        '### New features',
        '',
        '- Added pinned messages.',
        '  They stay on top.',
        '',
        '### Fixes and improvements',
        '',
        '- Fixed the jumpy scroll.',
      ].join('\n'),
    );
    expect(readFileSync(path.join(root, 'package.json'), 'utf8')).toBe(PACKAGE.replace('0.4.2', '0.5.0'));
    expect(readdirSync(path.join(root, CHANGES_DIR))).toEqual(['README.md']);
  });

  it('gives the command and the engine the version too, so a command alone still joins a running engine', () => {
    const manifests = [path.join('packages', 'cli', 'package.json'), path.join('server', 'package.json')];
    for (const manifest of manifests) {
      mkdirSync(path.dirname(path.join(root, manifest)), { recursive: true });
      writeFileSync(path.join(root, manifest), PACKAGE);
    }
    addChange(root, 'patch', 'Fixed the jumpy scroll.', '2026-10-16');
    cutVersion(root, '2026-10-16', false);
    for (const manifest of manifests)
      expect(readFileSync(path.join(root, manifest), 'utf8')).toBe(PACKAGE.replace('0.4.2', '0.4.3'));
  });

  it('changes nothing on a dry run, and refuses a release with no fragments', () => {
    addChange(root, 'major', 'Removed the old API.', '2026-10-16');
    expect(cutVersion(root, '2026-10-16', true).to).toBe('1.0.0');
    expect(readFileSync(path.join(root, CHANGELOG), 'utf8')).toBe(LOG);
    expect(existsSync(path.join(root, CHANGES_DIR, '20261016-removed-the-old-api.md'))).toBe(true);
    rmSync(path.join(root, CHANGES_DIR), { recursive: true });
    expect(() => cutVersion(root, '2026-10-16', false)).toThrow(/no change fragments/);
  });

  it('checks a tag against package.json, the changelog and pending fragments', () => {
    expect(tagProblems(root, 'v0.4.2')).toEqual([]);
    expect(tagProblems(root, 'v0.4.3')).toEqual([
      'tag v0.4.3 does not match package.json version 0.4.2 (expected v0.4.2)',
    ]);
    addChange(root, 'patch', 'Pending.', '2026-10-16');
    expect(tagProblems(root, 'v0.4.2')).toEqual([
      '1 change fragment(s) not released yet (run pnpm release:version first)',
    ]);
  });

  it('sets the version without reformatting package.json', () => {
    expect(setPackageVersion(PACKAGE, '9.9.9')).toBe(PACKAGE.replace('0.4.2', '9.9.9'));
  });
});
