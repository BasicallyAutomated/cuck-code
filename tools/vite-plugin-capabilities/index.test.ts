import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../config/capabilities.ts';
import { foldCapabilities, type CapabilityValues } from './index.ts';

// `demo` is no real group: feature:remove looks for reads of a removed feature's group (`CAPABILITIES.files`).
const VALUES: CapabilityValues = {
  commandPalette: { enabled: false },
  auth: { mode: 'none' },
  demo: { upload: true },
};

describe('foldCapabilities', () => {
  it('replaces each switch read with its literal, keeping every position', () => {
    const code = [
      "import { CAPABILITIES } from '../../config/capabilities.ts';",
      'export const Tools = () => (CAPABILITIES.commandPalette.enabled ? <Search /> : null);',
      "export const mode = CAPABILITIES.auth.mode === 'none';",
      'const upload = CAPABILITIES.demo.upload;',
    ].join('\n');
    const folded = foldCapabilities(code, 'src/app/x.tsx', VALUES);
    expect(folded).toBeDefined();
    expect(folded).toHaveLength(code.length);
    expect(folded?.split('\n').map((line) => line.length)).toEqual(code.split('\n').map((line) => line.length));
    expect(folded).toMatch(/\(\(false\s*\) \? <Search \/> : null\)/);
    expect(folded).toMatch(/= \("none"\s*\) === 'none'/);
    expect(folded).toMatch(/const upload = \(true\s*\);/);
    expect(folded).not.toMatch(/CAPABILITIES\.\w+\.\w+/);
  });

  it('leaves comments, strings, types, writes, groups and unknown switches alone', () => {
    const code = [
      '// CAPABILITIES.commandPalette.enabled off = no palette',
      "const label = 'CAPABILITIES.demo.upload';",
      "type Mode = (typeof CAPABILITIES)['auth']['mode'];",
      'const group = CAPABILITIES.demo;',
      'const unknown = CAPABILITIES.demo.nope;',
      'CAPABILITIES.demo.upload = false;',
    ].join('\n');
    expect(foldCapabilities(code, 'src/a.ts', VALUES)).toBeUndefined();
  });

  it('skips files that never read a switch', () => {
    expect(foldCapabilities('export const x = 1;', 'src/a.ts', VALUES)).toBeUndefined();
  });

  it('can fold every switch the config declares (each value is a literal)', () => {
    for (const [group, switches] of Object.entries(CAPABILITIES)) {
      for (const [key, value] of Object.entries(switches)) {
        const read = `CAPABILITIES.${group}.${key}`;
        const folded = foldCapabilities(`export const v = ${read};`, 'src/a.ts', CAPABILITIES);
        expect(folded, read).toContain(`(${JSON.stringify(value)}`);
      }
    }
  });
});
