/**
 * The project every conformance case starts from, described independently of any host. Each host's factory
 * materializes it (the Node host in a temp folder, the in-memory host in its virtual FS, the Rust host in its own
 * temp folder) and runs the same cases.
 */
import type { MemoryTestRule } from '../src/memory/tests.ts';

/** A symlink's target: a path relative to the link (inside the project), or a file or folder outside the root. */
export type LinkTarget = string | { readonly outside: string };

export interface ConformanceFixture {
  readonly files: Readonly<Record<string, string | Uint8Array>>;
  readonly symlinks: Readonly<Record<string, LinkTarget>>;
  /** Files outside the root (in a sibling folder): escapes must never read or write them. */
  readonly outside: Readonly<Record<string, string>>;
  /** Make the project a git repository with its files as the first commit (on `main`). */
  readonly git: boolean;
}

const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);

function withBom(text: string): Uint8Array {
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(BOM.length + body.length);
  out.set(BOM);
  out.set(body, BOM.length);
  return out;
}

export const BINARY_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x01, 0x02, 0xff]);

/** The test command both hosts recognize; the Node host really runs it (node's built-in runner, TAP output). */
export const TEST_COMMAND = 'node --test --test-reporter=tap math.test.mjs';

export const MATH_SOURCE = 'export const add = (a, b) => a - b;\nexport const mul = (a, b) => a * b;\n';
export const MATH_FIXED = 'export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n';

const MATH_TEST = [
  "import { test } from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import { add, mul } from './math.mjs';",
  "test('adds', () => { assert.equal(add(2, 3), 5); });",
  "test('multiplies', () => { assert.equal(mul(2, 3), 6); });",
  '',
].join('\n');

/** The in-memory host's runner, playing the same two tests by the same file contents. */
export const MATH_RULES: readonly MemoryTestRule[] = [
  {
    file: 'math.test.mjs',
    fullName: 'adds',
    line: 4,
    durationMs: 1,
    passWhen: [{ path: 'math.mjs', includes: 'a + b' }],
    failure: { message: 'Expected values to be strictly equal:', expected: '5', actual: '-1', line: 4 },
  },
  { file: 'math.test.mjs', fullName: 'multiplies', line: 5, durationMs: 1 },
];

export function standardFixture(options: { readonly git?: boolean } = {}): ConformanceFixture {
  return {
    files: {
      'README.md': '# Sample\n\nHello world.\n',
      'src/a.ts': 'export const a = 1;\nexport const b = 2;\n',
      'src/nested/deep.ts': 'export const deep = true;\n',
      'src/crlf.txt': 'one\r\ntwo\r\n',
      'src/bom.txt': withBom('with bom\n'),
      'src/image.bin': BINARY_BYTES,
      'src/empty.txt': '',
      '.hidden/x.txt': 'hidden needle\n',
      '.gitignore': 'ignored/\n*.log\n',
      'ignored/skip.ts': 'export const needle = 1;\n',
      'debug.log': 'needle in a log\n',
      'dup.txt': 'same\nsame\n',
      '.env': 'TOKEN=abc\n',
      'math.mjs': MATH_SOURCE,
      'math.test.mjs': MATH_TEST,
      'sub/keep.txt': 'keep\n',
    },
    symlinks: {
      'link-in.txt': 'README.md',
      'link-out.txt': { outside: 'outside.txt' },
      'link-dir': { outside: '.' },
      'dangling-out.txt': { outside: 'created-by-escape.txt' },
    },
    outside: { 'outside.txt': 'top secret\n' },
    git: options.git ?? false,
  };
}
