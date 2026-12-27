/** The downloads' own rules: names, the filled-in install scripts, and the zip the Windows one is packed as. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { brand } from '../brand/brand.config.ts';
import { brandNames } from './lib/brand-names.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { zipEntries, zipOf } from './native/engine/zip.ts';
import { archiveOf, fillScript, SYSTEMS, type System } from './release-portable.ts';

const script = (name: string) =>
  fillScript(readFileSync(path.join(REPO_ROOT, 'packaging', 'portable', name), 'utf8'), brand);
const { slug, cliCommand } = brandNames(brand);

describe('the portable downloads', () => {
  it('fills every name in both install scripts, and refuses one it does not know', () => {
    for (const name of ['install.sh', 'install.ps1']) {
      const text = script(name);
      expect(text).not.toMatch(/@[A-Z_]+@/);
      expect(text).toContain(brand.app.homepage);
      expect(text).toContain(`${cliCommand} open`);
    }
    expect(() => fillScript('@NOPE@', brand)).toThrow('NOPE');
  });

  it('asks for the very names the archives have', () => {
    const systems = Object.keys(SYSTEMS) as System[];
    for (const system of systems) {
      const [os = '', arch = ''] = system.split('-');
      const file = archiveOf(slug, '1.2.3', system);
      const text = script(os === 'windows' ? 'install.ps1' : 'install.sh');
      const pattern = os === 'windows' ? `"${slug}-$version-windows-$arch"` : `name=${slug}-$version-$os-$arch`;
      expect(text).toContain(pattern);
      expect(text).toContain(arch);
      expect(file).toBe(`${slug}-1.2.3-${os}-${arch}.${os === 'windows' ? 'zip' : 'tar.gz'}`);
    }
  });

  it('writes a shell script sh accepts, that runs nothing until its last line', () => {
    const text = script('install.sh');
    execFileSync('sh', ['-n'], { input: text });
    expect(text.trimEnd().endsWith('main "$@"')).toBe(true);
    // Cut anywhere before that line, it does nothing at all.
    const cut = text.slice(0, text.lastIndexOf('main "$@"'));
    expect(execFileSync('/bin/sh', ['-s'], { input: cut, env: { PATH: '/nowhere' } }).toString()).toBe('');
  });
});

describe('zipOf', () => {
  it('holds, for any files, exactly what was put in', () => {
    const files = fc.uniqueArray(
      fc.record({ name: fc.stringMatching(/^[a-zé][a-z0-9/._-]{0,30}$/), data: fc.uint8Array({ maxLength: 2000 }) }),
      { selector: (file) => file.name, maxLength: 20 },
    );
    fc.assert(
      fc.property(files, (list) => {
        const entries = list.map(({ name, data }) => ({ name, data: Buffer.from(data) }));
        const read = zipEntries(
          zipOf(entries),
          entries.map(({ name }) => name),
        );
        expect(read.size).toBe(entries.length);
        for (const { name, data } of entries) expect(read.get(name)?.equals(data)).toBe(true);
      }),
    );
  });
});
