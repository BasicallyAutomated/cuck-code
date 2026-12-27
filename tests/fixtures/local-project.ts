/**
 * A real folder for local mode's tests (the unit test over the Node host, the native e2e over the Rust host): the
 * mock backend's sample project "tiny-math" (src/mocks/code/sample-project.ts), with its math test rewritten for
 * Node's own runner so the test command really runs without installing anything (Node strips the types). The mock
 * agent's "fix the failing test" turn reads it, edits `src/math.ts` and runs the tests here.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SAMPLE_FILES } from '../../src/mocks/code/sample-project.ts';

/** Node's test runner with TAP output (what the tool hosts parse into cases). */
export const LOCAL_TEST_COMMAND = 'node --test --test-reporter=tap src/math.test.ts';

const lines = (...text: readonly string[]): string => `${text.join('\n')}\n`;

export const LOCAL_PROJECT_FILES: Readonly<Record<string, string>> = {
  ...SAMPLE_FILES,
  'src/math.test.ts': lines(
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { add, clamp, subtract } from './math.ts';",
    '',
    "test('add › adds two numbers', () => {",
    '  assert.equal(add(2, 3), 5);',
    '});',
    '',
    "test('subtract › subtracts the second number', () => {",
    '  assert.equal(subtract(5, 3), 2);',
    '});',
    '',
    "test('clamp › keeps a value inside the range', () => {",
    '  assert.equal(clamp(12, 0, 10), 10);',
    '});',
  ),
};

/** Writes the project into `root` (emptied first). */
export async function writeLocalProject(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
  for (const [rel, content] of Object.entries(LOCAL_PROJECT_FILES)) {
    const file = path.join(root, rel);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}
