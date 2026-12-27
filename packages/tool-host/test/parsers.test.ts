/** Text, hashing, diffs, globs, gitignore and the test-report adapters. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyHunks, diffHunks, formatHunks, parseHunks, parseUnifiedDiff } from '../src/lib/diff.ts';
import { globToRegExp, pathGlobMatcher } from '../src/lib/glob.ts';
import { etagOf, sha256Hex } from '../src/lib/sha256.ts';
import { decodeText, encodeText, toBase64 } from '../src/lib/text.ts';
import { parseXml } from '../src/lib/xml.ts';
import { IgnoreStack, parseGitignore } from '../src/host/walk.ts';
import { parseJunit } from '../src/reports/junit.ts';
import { parseTap } from '../src/reports/tap.ts';
import { validateCall } from '../src/protocol/validate.ts';
import { ToolFailure } from '../src/protocol/errors.ts';

describe('sha256', () => {
  it('matches node:crypto (the Node host hashes natively; etags must agree)', () => {
    for (const size of [0, 1, 55, 56, 63, 64, 65, 1000, 100_000]) {
      const data = new Uint8Array(size).map((_, index) => (index * 31 + size) & 0xff);
      expect(sha256Hex(data)).toBe(createHash('sha256').update(data).digest('hex'));
    }
    expect(etagOf(new TextEncoder().encode('abc'))).toBe(
      'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('text', () => {
  it('detects encodings, line endings and binary content, and round-trips', () => {
    expect(decodeText(new TextEncoder().encode('a\r\nb\r\n'))).toMatchObject({
      text: 'a\nb\n',
      lineEnding: 'crlf',
      encoding: 'utf-8',
    });
    expect(decodeText(new TextEncoder().encode('a\nb\r\n'))).toMatchObject({ lineEnding: 'mixed' });
    expect(decodeText(new Uint8Array([0x61, 0x00, 0x62]))).toEqual({ binary: true });
    expect(decodeText(new Uint8Array([0xc3, 0x28]))).toEqual({ binary: true });
    const utf16 = encodeText('héllo\nwörld\n', 'utf-16le', 'crlf');
    expect(decodeText(utf16)).toMatchObject({ text: 'héllo\nwörld\n', encoding: 'utf-16le', lineEnding: 'crlf' });
    expect(decodeText(encodeText('x\n', 'utf-16be', 'lf'))).toMatchObject({ text: 'x\n', encoding: 'utf-16be' });
    expect(toBase64(new Uint8Array([1, 2, 3, 4]))).toBe(Buffer.from([1, 2, 3, 4]).toString('base64'));
  });
});

describe('diffs', () => {
  it('produces minimal hunks that apply back, and refuses a stale patch', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', ''].join('\n');
    const after = ['a', 'B', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'J', 'k', ''].join('\n');
    const hunks = diffHunks(before, after, 1);
    expect(hunks.map((hunk) => [hunk.oldStart, hunk.oldLines, hunk.newStart, hunk.newLines])).toEqual([
      [1, 3, 1, 3],
      [9, 2, 9, 3],
    ]);
    expect(applyHunks(before, hunks)).toBe(after);
    const parsed = parseHunks(formatHunks(hunks, 'f.txt'));
    expect(parsed).toEqual(hunks);
    expect(applyHunks(after, hunks)).toBeNull();
    expect(diffHunks('', 'new\n')).toEqual([{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: ['+new'] }]);
    expect(applyHunks('', diffHunks('', 'new\n'))).toBe('new\n');
    expect(applyHunks('gone\n', diffHunks('gone\n', ''))).toBe('');
  });

  it('parses multi-file git diffs', () => {
    const text = [
      'diff --git a/x.ts b/x.ts',
      'index 1..2 100644',
      '--- a/x.ts',
      '+++ b/x.ts',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      'diff --git a/new.txt b/new.txt',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/new.txt',
      '@@ -0,0 +1 @@',
      '+hello',
      'diff --git a/img.png b/img.png',
      'Binary files a/img.png and b/img.png differ',
      '',
    ].join('\n');
    expect(parseUnifiedDiff(text).map((file) => [file.oldPath, file.newPath, file.binary, file.hunks.length])).toEqual([
      ['x.ts', 'x.ts', false, 1],
      [null, 'new.txt', false, 1],
      ['img.png', 'img.png', true, 0],
    ]);
  });
});

describe('globs and gitignore', () => {
  it('matches ** across directories, classes and alternatives', () => {
    expect(globToRegExp('**/*.ts').test('a/b/c.ts')).toBe(true);
    expect(globToRegExp('**/*.ts').test('c.ts')).toBe(true);
    expect(globToRegExp('src/*.ts').test('src/a/b.ts')).toBe(false);
    expect(globToRegExp('*.{js,ts}').test('a.ts')).toBe(true);
    expect(globToRegExp('file[0-9].txt').test('file7.txt')).toBe(true);
    expect(globToRegExp('docs/**').test('docs/a/b.md')).toBe(true);
    expect(pathGlobMatcher('*.ts')('deep/dir/x.ts')).toBe(true);
    expect(pathGlobMatcher('src/*.ts')('deep/src/x.ts')).toBe(false);
  });

  it('applies rules below their directory, with negation and directory-only rules', () => {
    const stack = new IgnoreStack()
      .with(parseGitignore('node_modules/\n*.log\n!keep.log\n/build\n', '.'))
      .with(parseGitignore('*.tmp\n', 'pkg'));
    expect(stack.ignored('node_modules', true)).toBe(true);
    expect(stack.ignored('a/node_modules', true)).toBe(true);
    expect(stack.ignored('node_modules', false)).toBe(false);
    expect(stack.ignored('x/debug.log', false)).toBe(true);
    expect(stack.ignored('keep.log', false)).toBe(false);
    expect(stack.ignored('build', true)).toBe(true);
    expect(stack.ignored('src/build', true)).toBe(false);
    expect(stack.ignored('pkg/a.tmp', false)).toBe(true);
    expect(stack.ignored('a.tmp', false)).toBe(false);
  });
});

describe('test reports', () => {
  it('reads JUnit XML (vitest-style) with failures, skips and locations', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="3" failures="1">
  <testsuite name="src/math.test.ts" tests="3" failures="1" skipped="1" time="0.01">
    <testcase classname="src/math.test.ts" name="math &gt; add &gt; adds" time="0.002">
      <failure message="expected -1 to be 5 // Object.is equality" type="AssertionError"><![CDATA[AssertionError: expected -1 to be 5
 ❯ src/math.test.ts:6:22]]></failure>
    </testcase>
    <testcase classname="src/math.test.ts" name="math &gt; subtracts" time="0.001"/>
    <testcase classname="src/math.test.ts" name="math &gt; later" time="0"><skipped/></testcase>
  </testsuite>
</testsuites>`;
    const suites = parseJunit(xml, (path) => path.replace('/abs/', ''));
    expect(suites?.[0]?.cases.map((testCase) => [testCase.fullName, testCase.status])).toEqual([
      ['math › add › adds', 'failed'],
      ['math › subtracts', 'passed'],
      ['math › later', 'skipped'],
    ]);
    expect(suites?.[0]?.cases[0]?.failure).toMatchObject({
      message: 'expected -1 to be 5 // Object.is equality',
      location: { path: 'src/math.test.ts', line: 6, column: 22 },
    });
    expect(parseJunit('<!DOCTYPE x [<!ENTITY a "b">]><x/>')).toBeNull();
    expect(parseXml('<a><b></a>')).toBeNull();
  });

  it('reads TAP with nested subtests, directives and YAML diagnostics', () => {
    const tap = [
      'TAP version 13',
      '# Subtest: math',
      '    # Subtest: adds',
      '    not ok 1 - adds',
      '      ---',
      '      duration_ms: 1.5',
      "      location: '/repo/src/math.test.mjs:4:3'",
      '      error: |-',
      '        Expected values to be strictly equal:',
      '',
      '        -1 !== 5',
      '      expected: 5',
      '      actual: -1',
      '      ...',
      '    ok 2 - subtracts # SKIP not today',
      '    1..2',
      'not ok 1 - math',
      '  ---',
      "  type: 'suite'",
      '  ...',
      'ok 2 - top level',
      '1..2',
    ].join('\n');
    const suites = parseTap(tap, (path) => path.replace('/repo/', ''));
    const cases = suites?.flatMap((suite) => suite.cases) ?? [];
    expect(cases.map((testCase) => [testCase.fullName, testCase.status])).toEqual([
      ['math › adds', 'failed'],
      ['math › subtracts', 'skipped'],
      ['top level', 'passed'],
    ]);
    expect(cases[0]?.failure).toMatchObject({
      message: 'Expected values to be strictly equal:',
      expected: '5',
      actual: '-1',
      location: { path: 'src/math.test.mjs', line: 4, column: 3 },
    });
    expect(cases[0]?.durationMs).toBe(2);
    expect(parseTap('just some output\n')).toBeNull();
  });
});

describe('validation', () => {
  it('validates each tool input exactly', () => {
    expect(validateCall('1', 'fs.read', { path: 'a', offset: 2 })).toEqual({
      id: '1',
      tool: 'fs.read',
      input: { path: 'a', offset: 2 },
    });
    const failure = (tool: string, input: unknown) => {
      try {
        validateCall('1', tool, input);
        return null;
      } catch (error) {
        return error instanceof ToolFailure ? [error.error.code, error.error.details?.['path']] : null;
      }
    };
    expect(failure('fs.edit', { path: 'a', baseEtag: 'e', edits: [{ oldText: '', newText: 'x' }] })).toEqual([
      'invalid_input',
      'input.edits.0.oldText',
    ]);
    expect(failure('cmd.run', { command: 'ls', env: { 'BAD NAME': 'x' } })).toEqual([
      'invalid_input',
      'input.env.BAD NAME',
    ]);
    expect(failure('fs.read', { path: 'a\0b' })).toEqual(['invalid_input', 'input.path']);
    expect(failure('pty.open', { cols: 0, rows: 10 })).toEqual(['invalid_input', 'input.cols']);
    expect(failure('git.commit', { message: 'm', paths: [''] })).toEqual(['invalid_input', 'input.paths.0']);
    expect(failure('nope', {})?.[0]).toBe('unknown_tool');
  });
});
