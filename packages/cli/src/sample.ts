/**
 * The sample project on disk, for `--mock`: "tiny-math" (the shared sample the mock coding agent's scenarios are
 * written for, src/mocks/code/sample-project.ts) in a real folder, with a test runner that works offline. Its tests
 * import `vitest`; here a few lines under node_modules/vitest map `describe`/`it`/`expect` onto Node's built-in
 * runner (and resolve the extensionless `./math` imports), so `node --test` runs them with no install and the mock
 * agent's fix really turns them green. The project's `.<command>/config.json` names that test command.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SAMPLE_FILES } from '../../../src/mocks/code/sample-project.ts';
import { PROJECT_DIR } from './brand.ts';

/** Node's runner over the sample's tests, TAP on stdout (the tool host reads it). Double quotes: sh and cmd.exe. */
export const SAMPLE_DISK_TEST_COMMAND =
  'node --import ./node_modules/vitest/register.js --test --test-isolation=none --test-reporter=tap "src/**/*.test.ts"';

const lines = (...text: readonly string[]): string => `${text.join('\n')}\n`;

const OFFLINE_VITEST: Readonly<Record<string, string>> = {
  'node_modules/vitest/package.json': lines(
    '{',
    '  "name": "vitest",',
    '  "version": "0.0.0-offline",',
    '  "description": "A stand-in for the sample project: describe/it/expect on node:test (no install needed).",',
    '  "type": "module",',
    '  "exports": { ".": "./index.js", "./register.js": "./register.js" }',
    '}',
  ),
  'node_modules/vitest/index.js': lines(
    "import assert from 'node:assert/strict';",
    "export { describe, it, test } from 'node:test';",
    '',
    'const show = (value) => (typeof value === "string" ? `\'${value}\'` : String(value));',
    '',
    'export function expect(actual) {',
    '  return {',
    '    toBe(expected) {',
    '      assert.ok(Object.is(actual, expected), `expected ${show(actual)} to be ${show(expected)} // Object.is equality`);',
    '    },',
    '    toEqual(expected) {',
    '      assert.deepStrictEqual(actual, expected);',
    '    },',
    '  };',
    '}',
  ),
  'node_modules/vitest/register.js': lines(
    "import { registerHooks } from 'node:module';",
    '',
    '// The sample imports `./math` without an extension (as bundlers allow); Node needs `./math.ts`.',
    'registerHooks({',
    '  resolve(specifier, context, next) {',
    '    try {',
    '      return next(specifier, context);',
    '    } catch (error) {',
    '      if (/^\\.\\.?\\//.test(specifier) && !/\\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);',
    '      throw error;',
    '    }',
    '  },',
    '});',
  ),
};

/** The sample's package.json with the offline test script (the rest as in the shared sample). */
function packageJson(): string {
  const base = JSON.parse(SAMPLE_FILES['package.json'] ?? '{}') as Record<string, unknown>;
  return `${JSON.stringify({ ...base, scripts: { test: SAMPLE_DISK_TEST_COMMAND } }, null, 2)}\n`;
}

/** Writes the sample project into `dir` (which should be empty). */
export async function writeSampleProject(dir: string): Promise<void> {
  const files: Record<string, string> = {
    ...SAMPLE_FILES,
    'package.json': packageJson(),
    ...OFFLINE_VITEST,
    [`${PROJECT_DIR}/config.json`]: `${JSON.stringify({ testCommand: SAMPLE_DISK_TEST_COMMAND }, null, 2)}\n`,
  };
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, ...rel.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}
