/** What the public snapshot writes in place of the owner's names, and when the check reads a tree that way. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkPrivateInfra, isNeverShip, neutralise, TERMS_FILE, type OwnerTerm } from './private-infra.ts';

const TERMS: readonly OwnerTerm[] = [
  { term: 'zebra', kind: 'machine', public: 'buildhost' },
  { term: 'zebracorp.app', kind: 'hostname', word: false, public: 'hub.example.com' },
  { term: 'unnamed', kind: 'machine' },
];
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function tree(terms: readonly OwnerTerm[], text: string): string {
  const root = mkdtempSync(path.join(tmpdir(), 'neutral-'));
  roots.push(root);
  mkdirSync(path.join(root, 'scripts'));
  writeFileSync(path.join(root, TERMS_FILE), JSON.stringify({ terms }));
  writeFileSync(path.join(root, 'a.ts'), text);
  return root;
}
// Written in two parts, so this file holds no such address itself.
const LAN = ['192', '168.7.9'].join('.');

describe('neutral names', () => {
  it('writes the public name for each term that has one, and a neutral LAN address', () => {
    expect(neutralise(`ssh zebra at ${LAN}, see zebracorp.app`, TERMS)).toBe(
      'ssh buildhost at 10.20.7.9, see hub.example.com',
    );
    // A longer word is another word.
    expect(neutralise('zebras', TERMS)).toBe('zebras');
  });

  it('an address with its dots escaped (a regular expression in a test) is found and renamed alike', () => {
    for (const dot of ['\\.', '\\\\.']) {
      const escaped = LAN.replaceAll('.', dot);
      expect(neutralise(`/at ${escaped}/`, [])).toBe(`/at ${['10', '20', '7', '9'].join(dot)}/`);
      const found = checkPrivateInfra(tree([], `/at ${escaped}/\n`), { asPublished: false }).findings;
      expect(found.map((finding) => finding.kind)).toEqual(['lan-ip']);
    }
  });

  it('the check reads a tree with public names as it will be published, and finds what stays', () => {
    const text = '// runs on zebra\n// and on unnamed\n';
    expect(checkPrivateInfra(tree(TERMS, text)).findings.map((finding) => finding.line)).toEqual([2]);
    // The published files themselves are read as they are.
    const strict = checkPrivateInfra(tree(TERMS, text), { asPublished: false });
    expect(strict.findings.map((finding) => finding.line)).toEqual([1, 2]);
  });

  it('a never-shipped pattern matches at any depth, and only what it names', () => {
    expect(isNeverShip('tests/e2e/a/b/shot.png')).toBe(true);
    expect(isNeverShip('tests/e2e/shot.png')).toBe(true);
    expect(isNeverShip('tests/e2e/shot.ts')).toBe(false);
    expect(isNeverShip('public/icon.png')).toBe(false);
  });
});
