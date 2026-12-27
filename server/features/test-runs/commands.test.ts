/**
 * What a background test run runs (./commands.ts): the selected files in place of the command’s patterns, and the
 * runner each package uses (issues 2026-12-11 run-tests-change-runs-everything-bare, 2026-12-14
 * targeted-tests-vitest-initsuite-crash).
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_TEST_COMMAND,
  nodeTestLine,
  shellWords,
  testRunPlan,
  wholeSuiteCommand,
  withFiles,
} from './commands.ts';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tree(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-plan-'));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content);
  }
  return dir;
}

const pkg = (body: object): string => JSON.stringify(body);

describe('the selected files in place of the command’s patterns', () => {
  it('drops the default command’s glob, so a targeted run never runs every file again', () => {
    expect(withFiles(DEFAULT_TEST_COMMAND, ['src/a.test.ts'])).toBe("node --test --test-reporter=tap 'src/a.test.ts'");
    expect(withFiles('node --import tsx --test --test-concurrency=4 "src/**/*.test.ts"', ['src/x.test.ts'])).toBe(
      "node --import tsx --test --test-concurrency=4 'src/x.test.ts'",
    );
    // A line with shell operators is never rewritten, only appended to.
    expect(withFiles('pnpm build && vitest run', ['a.test.ts'])).toBe("pnpm build && vitest run 'a.test.ts'");
    expect(withFiles('vitest run', [])).toBe('vitest run');
  });

  it('keeps every option and plain word, adds every file, and leaves no pattern (property)', () => {
    const plain = fc.stringMatching(/^[a-z][a-z0-9._/-]{0,12}$/);
    const option = plain.map((word) => `--${word}`);
    const glob = fc.tuple(plain, fc.constantFrom('*', '**/*', '?', '{a,b}')).map(([word, g]) => `'${word}${g}'`);
    fc.assert(
      fc.property(
        fc.array(fc.oneof(plain, option, glob), { minLength: 1, maxLength: 8 }),
        fc.array(plain, { minLength: 1, maxLength: 5 }),
        (words, files) => {
          const out = shellWords(withFiles(words.join(' '), files));
          expect(out).not.toBeNull();
          const values = (out ?? []).map((word) => word.value);
          expect(values.filter((value) => !value.startsWith('-') && /[*?[{]/.test(value))).toEqual([]);
          expect(values.slice(-files.length)).toEqual(files);
          const kept = words.filter((word) => !word.startsWith("'"));
          expect(values.slice(0, kept.length)).toEqual(kept);
        },
      ),
    );
  });

  it('asks a node script for TAP in place of the reporter it names', () => {
    expect(nodeTestLine('node --import tsx --test "src/**/*.test.ts"')).toBe(
      'node --import tsx --test --test-reporter=tap "src/**/*.test.ts"',
    );
    expect(nodeTestLine('node --test --test-reporter spec --test-reporter-destination=stdout x')).toBe(
      'node --test --test-reporter=tap x',
    );
    expect(nodeTestLine('vitest run')).toBeNull();
    expect(nodeTestLine('node scripts/test.mjs')).toBeNull();
  });
});

describe('the plan of a run', () => {
  it('runs the project’s own command when it names one, with the files in place of its patterns', async () => {
    const root = await tree({ 'package.json': pkg({ scripts: { test: 'vitest run' } }) });
    expect(await testRunPlan(root, "node --test 'test/**/*.test.mjs'", ['test/a.test.mjs'])).toEqual({
      steps: [{ dir: '.', command: "node --test 'test/a.test.mjs'", files: ['test/a.test.mjs'] }],
      uncovered: [],
    });
    expect((await testRunPlan(root, 'make test', null)).steps).toEqual([
      { dir: '.', command: 'make test', files: null },
    ]);
  });

  it('runs the root’s test script for a full run, and Node’s own runner only where there is none', async () => {
    const scripted = await tree({ 'package.json': pkg({ scripts: { test: 'turbo test' } }), 'pnpm-lock.yaml': '' });
    expect((await testRunPlan(scripted, null, null)).steps).toEqual([
      { dir: '.', command: 'npm run test', files: null },
    ]);
    const bare = await tree({
      'package.json': pkg({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }),
    });
    expect((await testRunPlan(bare, null, null)).steps).toEqual([
      { dir: '.', command: DEFAULT_TEST_COMMAND, files: null },
    ]);
  });

  it('runs the runner the root names for a full run with no test script, never every file under plain node', async () => {
    const vitest = await tree({ 'package.json': pkg({ devDependencies: { vitest: '5' } }), 'pnpm-lock.yaml': '' });
    expect((await testRunPlan(vitest, null, null)).steps).toEqual([
      { dir: '.', command: 'npx --no-install vitest run --reporter=tap-flat', files: null },
    ]);
    const jest = await tree({ 'package.json': pkg({ devDependencies: { jest: '30' } }), 'yarn.lock': '' });
    expect((await testRunPlan(jest, null, null)).steps).toEqual([{ dir: '.', command: 'yarn jest', files: null }]);
    expect(await wholeSuiteCommand(vitest, null)).toBe('npx --no-install vitest run --reporter=tap-flat');
    expect(await wholeSuiteCommand(vitest, 'make check')).toBe('make check');
    expect(await wholeSuiteCommand(await tree({}), null)).toBe(DEFAULT_TEST_COMMAND);
  });

  it('runs a vitest monorepo’s files from its config’s folder, one run for all of them (this repository’s shape)', async () => {
    const root = await tree({
      'package.json': pkg({
        scripts: { test: 'vitest run --project node --project unit' },
        devDependencies: { vitest: '5' },
      }),
      'pnpm-lock.yaml': '',
      'vitest.config.ts': '',
      'server/package.json': pkg({ name: '@x/server', scripts: { dev: 'node main.ts' } }),
      'packages/ui/package.json': pkg({ name: '@x/ui' }),
    });
    const files = ['packages/ui/src/a.test.tsx', 'server/features/b.test.ts'];
    expect(await testRunPlan(root, null, files)).toEqual({
      steps: [
        {
          dir: '.',
          command:
            "npx --no-install vitest run --reporter=tap-flat 'packages/ui/src/a.test.tsx' 'server/features/b.test.ts'",
          files,
        },
      ],
      uncovered: [],
    });
  });

  it('runs a package’s own `node --import tsx --test` script on just its files (AutoHUB’s shape)', async () => {
    const root = await tree({
      'package.json': pkg({ scripts: { test: 'turbo test' } }),
      'pnpm-lock.yaml': '',
      'apps/server/package.json': pkg({ scripts: { test: 'node --import tsx --test "src/**/*.test.ts"' } }),
      'packages/db/package.json': pkg({ scripts: { test: 'node --import tsx --test "scripts/mcp/*.test.ts"' } }),
      'tools/x.test.ts': "import { test } from 'node:test';\n",
      'tools/y.test.tsx': "import { test } from 'node:test';\n",
    });
    const plan = await testRunPlan(root, null, [
      'apps/server/src/llm-chat/compareTurn.test.ts',
      'packages/db/scripts/mcp/a.test.ts',
      'tools/x.test.ts',
      'tools/y.test.tsx',
    ]);
    expect(plan.steps.map((step) => step.command)).toEqual([
      "cd 'apps/server' && node --import tsx --test --test-reporter=tap 'src/llm-chat/compareTurn.test.ts'",
      "cd 'packages/db' && node --import tsx --test --test-reporter=tap 'scripts/mcp/a.test.ts'",
      "node --test --test-reporter=tap 'tools/x.test.ts'",
    ]);
    expect(plan.uncovered).toEqual(['tools/y.test.tsx: no test runner is known for it (its package names none)']);
  });
});
