/**
 * Round two, A5.44: what the definition of done refuses to count as green (./harness-change.ts), and how a command's
 * output is read (./runner.ts): a run that could not start is `error`, never red; failures are named so a red the
 * change made is told from one that was there before it.
 */
import { describe, expect, it } from 'vitest';
import { harnessChanges, harnessReason } from './harness-change.ts';
import { couldNotStart, failureLines } from './runner.ts';

const reader =
  (files: Readonly<Record<string, string>>) =>
  (file: string): Promise<string | null> =>
    Promise.resolve(files[file] ?? null);

describe('harness changes', () => {
  const before = {
    'package.json': JSON.stringify({ scripts: { typecheck: 'tsc -b', test: 'vitest run' }, dependencies: { a: '1' } }),
    'tsconfig.json': '{ "include": ["src"], "compilerOptions": { "strict": true } }',
    'vitest.config.ts': 'export default { test: { include: ["**/*.test.ts"] } };',
    'src/a.test.ts': 'it("x", () => {});',
    'pyproject.toml': '[project]\nname = "x"\n[tool.pytest.ini_options]\naddopts = "-q"\n',
  };

  it('flags the checks’ own scripts and configuration, and a test that is gone', async () => {
    const now = {
      ...before,
      'package.json': JSON.stringify({ scripts: { typecheck: 'exit 0', test: 'vitest run' } }),
      'tsconfig.json': '{ "include": ["src"], "exclude": ["src/broken.ts"], "compilerOptions": { "strict": true } }',
      'vitest.config.ts': 'export default { test: { passWithNoTests: true } };',
      'pyproject.toml': '[project]\nname = "x"\n[tool.pytest.ini_options]\naddopts = "-q -k not_slow"\n',
    } as Record<string, string>;
    delete now['src/a.test.ts'];
    const found = await harnessChanges(
      ['package.json', 'tsconfig.json', 'vitest.config.ts', 'src/a.test.ts', 'pyproject.toml'],
      reader(now),
      reader(before),
    );
    expect(found.map((line) => line.split(':')[0])).toEqual([
      'package.json',
      'tsconfig.json',
      'vitest.config.ts',
      'src/a.test.ts',
      'pyproject.toml',
    ]);
  });

  it('leaves ordinary changes alone: dependencies, a new script, a new test, other pyproject sections', async () => {
    const now = {
      ...before,
      'package.json': JSON.stringify({
        scripts: { typecheck: 'tsc -b', test: 'vitest run', lint: 'eslint .' },
        dependencies: { a: '2', b: '1' },
      }),
      'pyproject.toml': '[project]\nname = "y"\n[tool.pytest.ini_options]\naddopts = "-q"\n',
      'src/b.test.ts': 'it("y", () => {});',
    };
    expect(
      await harnessChanges(['package.json', 'pyproject.toml', 'src/b.test.ts'], reader(now), reader(before)),
    ).toEqual([]);
  });
});

describe('reading a command’s output', () => {
  it('a run that could not start is named, whatever it exited with', () => {
    expect(couldNotStart('sh: 1: vitest: not found')).not.toBeNull();
    expect(couldNotStart('/usr/bin/python3: No module named pytest')).not.toBeNull();
    expect(couldNotStart('No test files found, exiting with code 1')).not.toBeNull();
    expect(couldNotStart('bash: mypy: command not found')).not.toBeNull();
    expect(couldNotStart('src/a.ts(1,1): error TS2322: x')).toBeNull();
    expect(couldNotStart(null)).toBeNull();
  });

  it('failures are named without positions, so the same error after an edit above it is the same failure', () => {
    const one = failureLines('src/a.ts(3,5): error TS2322: Type "a" is not assignable.\nnot ok 2 - adds numbers\n');
    const moved = failureLines('src/a.ts(9,5): error TS2322: Type "a" is not assignable.\nnot ok 7 - adds numbers\n');
    expect(one).toEqual(['src/a.ts: TS2322 Type "a" is not assignable.', 'test: adds numbers']);
    expect(moved).toEqual(one);
    expect(failureLines('FAILED tests/test_a.py::test_one - assert 1 == 2')).toEqual([
      'test: tests/test_a.py::test_one',
    ]);
    expect(failureLines('all good')).toEqual([]);
  });
});

describe('the harness change names what changed (test 5d, 2026-11-28)', () => {
  it('a changed test script is named with its before and after; a new dependency is not a harness change', async () => {
    const before = JSON.stringify({ scripts: { test: 'node --test test/' }, devDependencies: {} });
    const now = JSON.stringify({ scripts: { test: 'node --test' }, devDependencies: { typescript: '5.8.0' } });
    const found = await harnessChanges(
      ['package.json'],
      () => Promise.resolve(now),
      () => Promise.resolve(before),
    );
    expect(found).toEqual([
      'package.json: the checks\' own configuration changed (its `test` script changed ("node --test test/" -> "node --test"))',
    ]);
    const depsOnly = JSON.stringify({
      scripts: { test: 'node --test test/' },
      devDependencies: { typescript: '5.8.0' },
    });
    expect(
      await harnessChanges(
        ['package.json'],
        () => Promise.resolve(depsOnly),
        () => Promise.resolve(before),
      ),
    ).toEqual([]);
  });

  it("the reason tells the model to propose a broken check's fix, never to leave it broken", () => {
    const reason = harnessReason("package.json: the checks' own configuration changed");
    expect(reason).toContain('propose_test_change');
    expect(reason).toContain('never leave it broken');
  });
});
