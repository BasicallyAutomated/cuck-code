/**
 * The sample project the mock coding workspace serves (and the CLI's `--mock` seeds a folder with): "tiny-math", a
 * small TypeScript library with one failing test (`add` subtracts). The fake test runner's rules decide each case
 * from the files as they are, so the mock agent's fix really turns the suite green. Data only.
 */
import type { MemoryTestRule } from '../../../packages/tool-host/src/memory/tests.ts';

export const SAMPLE_PROJECT_NAME = 'tiny-math';
export const SAMPLE_TEST_COMMAND = 'pnpm test';

const lines = (...text: readonly string[]): string => `${text.join('\n')}\n`;

export const SAMPLE_FILES: Readonly<Record<string, string>> = {
  'package.json': lines(
    '{',
    '  "name": "tiny-math",',
    '  "version": "0.1.0",',
    '  "type": "module",',
    '  "scripts": { "test": "vitest run" },',
    '  "devDependencies": { "vitest": "^3.2.0" }',
    '}',
  ),
  'README.md': lines(
    '# tiny-math',
    '',
    'Small arithmetic and formatting helpers.',
    '',
    '```ts',
    "import { add, formatDuration } from 'tiny-math';",
    '',
    'add(2, 3); // 5',
    "formatDuration(65_000); // '1:05'",
    '```',
  ),
  'tsconfig.json': lines(
    '{',
    '  "compilerOptions": { "strict": true, "module": "ESNext", "target": "ES2022" },',
    '  "include": ["src"]',
    '}',
  ),
  '.gitignore': lines('node_modules/', 'dist/'),
  'src/index.ts': lines("export * from './math';", "export * from './format';"),
  'src/math.ts': lines(
    '/** Small arithmetic helpers. */',
    'export function add(a: number, b: number): number {',
    '  return a - b;',
    '}',
    '',
    'export function subtract(a: number, b: number): number {',
    '  return a - b;',
    '}',
    '',
    'export function clamp(value: number, min: number, max: number): number {',
    '  return Math.min(max, Math.max(min, value));',
    '}',
  ),
  'src/math.test.ts': lines(
    "import { describe, expect, it } from 'vitest';",
    "import { add, clamp, subtract } from './math';",
    '',
    "describe('add', () => {",
    "  it('adds two numbers', () => {",
    '    expect(add(2, 3)).toBe(5);',
    '  });',
    '});',
    '',
    "describe('subtract', () => {",
    "  it('subtracts the second number', () => {",
    '    expect(subtract(5, 3)).toBe(2);',
    '  });',
    '});',
    '',
    "describe('clamp', () => {",
    "  it('keeps a value inside the range', () => {",
    '    expect(clamp(12, 0, 10)).toBe(10);',
    '  });',
    '});',
  ),
  'src/format.ts': lines(
    '/** Formats a duration in milliseconds as m:ss. */',
    'export function formatDuration(ms: number): string {',
    '  const totalSeconds = Math.floor(ms / 1000);',
    '  const minutes = Math.floor(totalSeconds / 60);',
    '  const seconds = totalSeconds % 60;',
    "  return `${minutes}:${String(seconds).padStart(2, '0')}`;",
    '}',
  ),
  'src/format.test.ts': lines(
    "import { describe, expect, it } from 'vitest';",
    "import { formatDuration } from './format';",
    '',
    "describe('formatDuration', () => {",
    "  it('formats minutes and seconds', () => {",
    "    expect(formatDuration(65_000)).toBe('1:05');",
    '  });',
    '});',
  ),
};

/** The fake runner: one rule per test case (src/math.test.ts and src/format.test.ts, plus the ones the agent adds). */
export const SAMPLE_TEST_RULES: readonly MemoryTestRule[] = [
  {
    file: 'src/math.test.ts',
    fullName: 'add › adds two numbers',
    line: 5,
    durationMs: 2,
    passWhen: [{ path: 'src/math.ts', includes: 'return a + b;' }],
    failure: { message: 'expected -1 to be 5 // Object.is equality', expected: '5', actual: '-1', line: 6 },
  },
  { file: 'src/math.test.ts', fullName: 'subtract › subtracts the second number', line: 11, durationMs: 1 },
  { file: 'src/math.test.ts', fullName: 'clamp › keeps a value inside the range', line: 17, durationMs: 1 },
  {
    file: 'src/math.test.ts',
    fullName: 'multiply › multiplies two numbers',
    line: 23,
    durationMs: 1,
    passWhen: [{ path: 'src/math.ts', includes: 'return a * b;' }],
    failure: { message: 'multiply is not a function', line: 24 },
  },
  { file: 'src/format.test.ts', fullName: 'formatDuration › formats minutes and seconds', line: 5, durationMs: 1 },
  {
    file: 'src/format.test.ts',
    fullName: 'formatDuration › formats hours',
    line: 9,
    durationMs: 1,
    passWhen: [{ path: 'src/format.ts', includes: "String(minutes).padStart(2, '0')" }],
    failure: {
      message: "expected '1:1:05' to be '1:01:05' // Object.is equality",
      expected: '1:01:05',
      actual: '1:1:05',
      line: 10,
    },
  },
];

/** Language ids by extension (what `CodeFile.language` reports). */
export const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  json: 'json',
  md: 'markdown',
  css: 'css',
  html: 'html',
  rs: 'rust',
  py: 'python',
};
