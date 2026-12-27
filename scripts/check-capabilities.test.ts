import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../config/capabilities.ts';
import {
  applyFlip,
  CAPABILITIES_FILE,
  chooseFlips,
  failedTests,
  flips,
  GROUP_TESTS,
  parseShard,
  shardOf,
  testsFor,
} from './check-capabilities.ts';
import { REPO_ROOT } from './lib/paths.ts';

const SOURCE = [
  'export const CAPABILITIES = {',
  '  /** Sign-in. */',
  '  auth: {',
  "    mode: 'none' as 'none' | 'optional' | 'required',",
  '    onboarding: true as boolean,',
  '  },',
  '  files: { upload: true as boolean, folders: false as boolean },',
  '} as const;',
].join('\n');
const VALUES = { auth: { mode: 'none', onboarding: true }, files: { upload: true, folders: false } };

describe('check:capabilities', () => {
  it('lists every value a switch does not ship with', () => {
    expect(flips(SOURCE, VALUES).map((flip) => `${flip.group}.${flip.key}=${flip.value}`)).toEqual([
      "auth.mode='optional'",
      "auth.mode='required'",
      'auth.onboarding=false',
      'files.upload=false',
      'files.folders=true',
    ]);
  });

  it('--shard deals the switch values into disjoint slices that together are the whole run', () => {
    const all = flips(SOURCE, VALUES);
    const slices = [1, 2].map((index) => shardOf(all, index, 2));
    expect(slices.map((slice) => slice.length)).toEqual([3, 2]);
    expect(slices.flat().sort((a, b) => all.indexOf(a) - all.indexOf(b))).toEqual(all);
    expect(new Set(slices.flat()).size).toBe(all.length);
    expect(shardOf(all, 1, 1)).toEqual(all);
    expect(parseShard('2/3')).toEqual({ index: 2, count: 3 });
    for (const bad of ['0/2', '3/2', '1', 'a/b', '1/0']) expect(() => parseShard(bad)).toThrow(/--shard/);
  });

  it('--only takes a list of groups and switches, and refuses a name that matches none', () => {
    const all = flips(SOURCE, VALUES);
    const key = (flip: { group: string; key: string }) => `${flip.group}.${flip.key}`;
    expect(chooseFlips(all, { index: 1, count: 1 }, undefined)).toEqual(all);
    expect(chooseFlips(all, { index: 1, count: 1 }, 'files').map(key)).toEqual(['files.upload', 'files.folders']);
    expect(chooseFlips(all, { index: 1, count: 1 }, 'files,auth.onboarding').map(key)).toEqual([
      'auth.onboarding',
      'files.upload',
      'files.folders',
    ]);
    expect(chooseFlips(all, { index: 1, count: 1 }, 'auth,files')).toEqual(all);
    // With a shard too: the slice first, then the names.
    expect(chooseFlips(all, { index: 2, count: 2 }, 'auth,files')).toEqual(shardOf(all, 2, 2));
    expect(() => chooseFlips(all, { index: 1, count: 1 }, 'files,billing')).toThrow(/--only billing names no group/);
  });

  it('changes exactly one value, in a block or a one-line group', () => {
    const one = applyFlip(SOURCE, { group: 'files', key: 'folders', value: 'true' });
    expect(one).toContain('  files: { upload: true as boolean, folders: true as boolean },');
    const mode = applyFlip(SOURCE, { group: 'auth', key: 'mode', value: "'required'" });
    expect(mode).toContain("    mode: 'required' as 'none' | 'optional' | 'required',");
    expect(mode.split('\n').filter((line, index) => line !== SOURCE.split('\n')[index])).toHaveLength(1);
  });

  it('refuses a switch whose type is its literal (the other value would not typecheck)', () => {
    const narrow = SOURCE.replace('onboarding: true as boolean', 'onboarding: true');
    expect(() => flips(narrow, VALUES)).toThrow(/auth\.onboarding: widen it/);
  });

  it('reads the real file: every switch is widened and every group has its tests', () => {
    const source = readFileSync(path.join(REPO_ROOT, CAPABILITIES_FILE), 'utf8');
    expect(flips(source, CAPABILITIES).length).toBeGreaterThan(Object.keys(CAPABILITIES).length);
    for (const group of Object.keys(CAPABILITIES)) {
      expect(GROUP_TESTS[group], group).toBeDefined();
      expect(testsFor(group)).toContain('tests/unit/shell');
    }
  });

  it('pulls the failed tests out of vitest output, colours and all', () => {
    const output =
      '\u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m \u001b[30m\u001b[42m unit \u001b[49m\u001b[39m a.test.tsx > x';
    expect(failedTests(`${output}\n${output}\n ✓ fine`)).toEqual(['    a.test.tsx > x']);
  });
});
