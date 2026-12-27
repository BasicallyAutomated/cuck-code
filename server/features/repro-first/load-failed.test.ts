/**
 * submit_repro refused repros that loaded and failed their assertion as "does not LOAD there" (2026-12-02..04: a
 * slingshot repro script, a preview-proxy test, a brand-preview page test). Each was a plain script: `assert.ok(…)` at
 * its top level, outside any `test()`. `node --test` reports such a file's failure at FILE level (`not ok 1 - <the
 * file>`), which ./host.ts › loadFailedIn read as a load failure whatever had thrown.
 *
 * Claims, on the output of real `node --test --test-reporter=tap` runs (the project's default command, one file):
 *
 *  - a script that loads and fails its own assertion is NOT a load failure;
 *  - a file whose import does not resolve IS one, and so is a file that throws something other than an assertion
 *    before any test (a vitest file under `node --test` crashes inside vitest this way).
 *
 * Negative control: on the code before this change the first claim fails (the file-level `not ok` alone decided).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadFailedIn } from './host.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'repro-load-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }\n');

/** `content` as `file` in the tree, run alone under `node --test` with TAP: its whole output. */
function run(file: string, content: string): string {
  writeFileSync(path.join(dir, file), content);
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { cwd: dir, encoding: 'utf8' });
  expect(result.status).toBe(1);
  return result.stdout + result.stderr;
}

describe('loadFailedIn on real node --test runs', () => {
  it('a script that loads and fails its own assertion is a failing repro, not a load failure', () => {
    const output = run(
      'layout.test.js',
      [
        "import assert from 'node:assert/strict';",
        "const { readFileSync } = await import('node:fs');",
        "const css = readFileSync('package.json', 'utf8');",
        "assert.ok(css.includes('flex-grow'), '.section must grow in its flex column');",
        '',
      ].join('\n'),
    );
    expect(output).toMatch(/^not ok 1 - layout\.test\.js$/m);
    expect(loadFailedIn(output, 'layout.test.js')).toBe(false);
  });

  it('an import that does not resolve is a load failure', () => {
    const output = run('missing.test.js', "import { fixed } from './not-there.js';\nfixed();\n");
    expect(loadFailedIn(output, 'missing.test.js')).toBe(true);
  });

  it('a file that throws something else before any test is a load failure', () => {
    const output = run(
      'crash.test.js',
      'throw new TypeError("Cannot read properties of undefined (reading \'config\')");\n',
    );
    expect(output).toMatch(/^not ok 1 - crash\.test\.js$/m);
    expect(loadFailedIn(output, 'crash.test.js')).toBe(true);
  });
});
