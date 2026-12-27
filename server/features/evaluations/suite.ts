/**
 * The standard evaluation suite (A4b.10; DESIGN § Further ideas › Filling gaps 9): small coding and automation tasks
 * with CHECKABLE outcomes. Each task is a folder of files, a request, the files the model may write, and a check: a
 * `node --test` file the model never sees as writable, run through the background-test executor
 * (../test-runs/executor.ts) in a sandbox folder of its own. A task passes only when its check passes.
 *
 * VERSIONED: any change to a task's files, request or check is a new `SUITE_VERSION`, so a score is only ever compared
 * with scores of the same suite.
 */

export interface EvalTask {
  readonly id: string;
  /** The runtime's task kind (packages/agent-runtime/src/loop/tiers.ts): what learned routing files the result under. */
  readonly kind: string;
  readonly title: string;
  readonly request: string;
  /** The starting files (root-relative path → content). */
  readonly files: Readonly<Record<string, string>>;
  /** The only paths the answer may write; anything else in it is ignored. */
  readonly writable: readonly string[];
  /** The check file (root-relative), written last so no answer can replace it. */
  readonly checkPath: string;
  readonly check: string;
}

export interface EvalSuite {
  readonly version: string;
  readonly tasks: readonly EvalTask[];
}

export const SUITE_VERSION = 'v1';

/** The command a check runs with (TAP, so the executor reads the counts). */
export const checkCommand = (task: EvalTask): string => `node --test --test-reporter=tap ${task.checkPath}`;

const test = (body: string): string =>
  `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n${body}\n`;

export const STANDARD_SUITE: EvalSuite = {
  version: SUITE_VERSION,
  tasks: [
    {
      id: 'rename-export',
      kind: 'mechanical',
      title: 'Rename an exported function',
      request: 'Rename the exported function `sum` in math.mjs to `add`. Keep what it does.',
      files: { 'math.mjs': 'export function sum(a, b) {\n  return a + b;\n}\n' },
      writable: ['math.mjs'],
      checkPath: 'check.test.mjs',
      check: test(
        "import * as math from './math.mjs';\n" +
          "test('add is exported and adds', () => { assert.equal(math.add(2, 3), 5); });\n" +
          "test('sum is gone', () => { assert.equal('sum' in math, false); });",
      ),
    },
    {
      id: 'fix-off-by-one',
      kind: 'feature',
      title: 'Fix an off-by-one',
      request: '`range(n)` in range.mjs should return [0, 1, …, n - 1]. It returns one number too many. Fix it.',
      files: {
        'range.mjs':
          'export function range(n) {\n  const out = [];\n  for (let i = 0; i <= n; i++) out.push(i);\n  return out;\n}\n',
      },
      writable: ['range.mjs'],
      checkPath: 'check.test.mjs',
      check: test(
        "import { range } from './range.mjs';\n" +
          "test('range(3)', () => { assert.deepEqual(range(3), [0, 1, 2]); });\n" +
          "test('range(0)', () => { assert.deepEqual(range(0), []); });",
      ),
    },
    {
      id: 'validate-email',
      kind: 'feature',
      title: 'Add a validation',
      request:
        'Write `isEmail(text)` in validate.mjs: true when the text has exactly one @, something before it, and a ' +
        'dot in the part after it with something on both sides of that dot. Export it.',
      files: { 'validate.mjs': '// isEmail goes here\n' },
      writable: ['validate.mjs'],
      checkPath: 'check.test.mjs',
      check: test(
        "import { isEmail } from './validate.mjs';\n" +
          "test('good', () => { assert.equal(isEmail('ada@example.com'), true); });\n" +
          "test('bad', () => { for (const bad of ['', 'ada', '@x.io', 'a@@x.io', 'a@x', 'a@x.']) " +
          'assert.equal(isEmail(bad), false, bad); });',
      ),
    },
    {
      id: 'slugify',
      kind: 'tests',
      title: 'Make the tests pass',
      request:
        'slug.test.mjs describes `slugify(text)`. Write slug.mjs so those tests pass: lower case, runs of anything ' +
        'but a-z and 0-9 become one dash, no dash at either end.',
      files: {
        'slug.mjs': '',
        'slug.test.mjs': test(
          "import { slugify } from './slug.mjs';\n" +
            "test('words', () => { assert.equal(slugify('Hello, World!'), 'hello-world'); });\n" +
            "test('runs', () => { assert.equal(slugify('  a -- b  '), 'a-b'); });",
        ),
      },
      writable: ['slug.mjs'],
      checkPath: 'check.test.mjs',
      check: test(
        "import { slugify } from './slug.mjs';\n" +
          "test('words', () => { assert.equal(slugify('Hello, World!'), 'hello-world'); });\n" +
          "test('runs', () => { assert.equal(slugify('  a -- b  '), 'a-b'); });\n" +
          "test('digits', () => { assert.equal(slugify('Top 10 Tips'), 'top-10-tips'); });",
      ),
    },
    {
      id: 'nightly-schedule',
      kind: 'automation',
      title: 'Write an automation',
      request:
        'Write schedule.json: an automation that runs the command `npm test` every night at 02:30 UTC. Its shape is ' +
        '{"name": string, "cron": a five-field cron string, "steps": [{"run": string}]}. Name it "nightly tests".',
      files: { 'schedule.json': '{}\n' },
      writable: ['schedule.json'],
      checkPath: 'check.test.mjs',
      check: test(
        "import { readFileSync } from 'node:fs';\n" +
          "const job = JSON.parse(readFileSync(new URL('./schedule.json', import.meta.url), 'utf8'));\n" +
          "test('named', () => { assert.equal(job.name, 'nightly tests'); });\n" +
          "test('02:30 every day', () => { assert.equal(job.cron.trim().split(/\\s+/).slice(0, 5).join(' '), '30 2 * * *'); });\n" +
          "test('runs npm test', () => { assert.deepEqual(job.steps.map((s) => s.run), ['npm test']); });",
      ),
    },
  ],
};
