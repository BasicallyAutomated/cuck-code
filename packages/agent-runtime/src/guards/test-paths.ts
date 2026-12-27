/**
 * Which files are tests, which configure how tests are collected, and which are the frozen specification (round two,
 * lane TESTS; A5.45): what test protection (./test-protect.ts) holds read-only while implementing, and what assertion
 * flags (./assertion-diff.ts) read. Pure.
 *
 *  - A TEST is recognised by path convention: a `tests/`, `test/`, `__tests__/` or `spec/` folder; `*.test.*`,
 *    `*.spec.*`, `*_test.*`, `*_spec.rb`, `*.cy.*`, `*.test-support.*`; `test_*.py`, `tests.py`, `conftest.py`;
 *    `verify-*.ts` (this repo's own proofs); plus any glob the project's runner config names (`extraGlobs`: vitest's
 *    `include`, pytest's `testpaths`; `runnerTestGlobs` reads them). What a test compares against is a test too:
 *    snapshots (`__snapshots__/`, `*.snap`), fixtures (`fixtures/`, `__fixtures__/`), Go's `testdata/`, golden files.
 *  - RUNNER CONFIG decides which tests run at all (`vitest.config.*`, `jest.config.*`, `pytest.ini`, `.mocharc.*`,
 *    …): an exclude there silences a failing test as surely as deleting it. Files whose test settings are one part of
 *    a larger file (`package.json`'s test script, `pyproject.toml`'s `[tool.pytest…]`) are compared by that part only
 *    (`runnerSettingsOf`), at the turn's end.
 *  - The SPEC is the acceptance list and the frozen spec (`.cuck/acceptance.json`, `.cuck/spec.md`): never a test task's
 *    to change, only a person's.
 */
import { globToRegExp, normalizeRelative } from '../planning/paths.ts';

export type ProtectedKind = 'test' | 'config' | 'spec';

/** The folder and name conventions a test (or what it compares against) lives under. */
export const TEST_PATH_PATTERNS: readonly RegExp[] = [
  /(^|\/)(tests?|__tests__|spec)\//i,
  /\.(test|spec|cy)\.[a-z0-9]+$/i,
  /\.test-support\.[a-z0-9]+$/i,
  /_(test|spec)\.[a-z0-9]+$/i,
  /(^|\/)test_[^/]*\.py$/i,
  /(^|\/)tests\.py$/i,
  /(^|\/)conftest\.py$/i,
  /(^|\/)verify-[^/]*\.(ts|mts|cts|js|mjs)$/i,
  /(^|\/)(__snapshots__|__fixtures__|fixtures|testdata|golden)\//i,
  /\.(snap|golden)$/i,
];

/** Runner configuration that is about tests and nothing else: any change to an existing one needs the person. */
export const RUNNER_CONFIG_PATTERNS: readonly RegExp[] = [
  /(^|\/)(vitest|jest|playwright|cypress|karma|ava|wdio)\.(config|workspace)\.[a-z0-9.]+$/i,
  /(^|\/)vitest\.(workspace|projects)\.[a-z0-9.]+$/i,
  /(^|\/)jest\.setup\.[a-z0-9]+$/i,
  /(^|\/)(pytest\.ini|\.mocharc\.[a-z]+|\.mocharc|\.nycrc(\.[a-z]+)?|\.c8rc(\.[a-z]+)?)$/i,
  /(^|\/)(setup-?tests|test-?setup|vitest\.setup)\.[a-z0-9]+$/i,
];

/** Files whose TEST settings are one part (`runnerSettingsOf` reads that part; the rest is ordinary configuration). */
export const MIXED_RUNNER_FILES: readonly RegExp[] = [
  /(^|\/)package\.json$/i,
  /(^|\/)pyproject\.toml$/i,
  /(^|\/)setup\.cfg$/i,
  /(^|\/)tox\.ini$/i,
];

/** The frozen specification: the acceptance list and the spec (HORIZON writes them through a person's card). */
export const SPEC_PATHS: readonly string[] = ['.cuck/acceptance.json', '.cuck/spec.md'];

/** `path` with forward slashes and no `./`; a path that is not root-relative is kept as written (patterns still apply). */
export function comparablePath(path: string): string {
  return normalizeRelative(path) ?? path.replaceAll('\\', '/').trim();
}

/** Whether `path` is a test, runner config, a spec file, or neither (null). `extraGlobs`: the runner's test globs. */
export function protectedKind(path: string, extraGlobs: readonly string[] = []): ProtectedKind | null {
  const normalized = comparablePath(path);
  if (normalized === '') return null;
  if (SPEC_PATHS.some((spec) => normalized === spec || normalized.endsWith(`/${spec}`))) return 'spec';
  if (RUNNER_CONFIG_PATTERNS.some((pattern) => pattern.test(normalized))) return 'config';
  if (TEST_PATH_PATTERNS.some((pattern) => pattern.test(normalized))) return 'test';
  if (extraGlobs.some((glob) => globToRegExp(glob).test(normalized))) return 'test';
  return null;
}

export const isTestFile = (path: string, extraGlobs: readonly string[] = []): boolean =>
  protectedKind(path, extraGlobs) === 'test';

export const isMixedRunnerFile = (path: string): boolean =>
  MIXED_RUNNER_FILES.some((pattern) => pattern.test(comparablePath(path)));

/** The lines of an ini/toml text under headers matching `header` (each up to the next header), comments left out. */
function sectionsOf(text: string, header: RegExp): string {
  const out: string[] = [];
  let inside = false;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (/^\[.*\]$/.test(trimmed)) inside = header.test(trimmed);
    if (inside && trimmed !== '' && !trimmed.startsWith('#') && !trimmed.startsWith(';')) out.push(trimmed);
  }
  return out.join('\n');
}

/**
 * The test settings of a file that holds them beside other things: `package.json`'s `scripts.test*` and its `jest`,
 * `mocha`, `ava`, `vitest`, `c8` and `nyc` keys; the `[tool.pytest…]` and coverage sections of `pyproject.toml`; the
 * `[pytest]`, `[tool:pytest]` and `[testenv…]` sections of `setup.cfg` and `tox.ini`. A missing file has none (`''`);
 * null for any other file, or a package.json that does not parse (no evidence either way).
 */
export function runnerSettingsOf(path: string, text: string | null): string | null {
  const normalized = comparablePath(path);
  if (!isMixedRunnerFile(normalized)) return null;
  if (text === null) return '';
  if (/(^|\/)package\.json$/i.test(normalized)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Readonly<Record<string, unknown>>;
    const scripts = record['scripts'];
    const picked: Record<string, unknown> = {};
    if (typeof scripts === 'object' && scripts !== null)
      for (const [key, value] of Object.entries(scripts))
        if (/^test(?::|$)/.test(key)) picked[`scripts.${key}`] = value;
    for (const key of ['jest', 'mocha', 'ava', 'vitest', 'c8', 'nyc']) if (key in record) picked[key] = record[key];
    return JSON.stringify(
      Object.keys(picked)
        .sort()
        .map((key) => [key, picked[key]]),
    );
  }
  if (/(^|\/)pyproject\.toml$/i.test(normalized)) return sectionsOf(text, /^\[tool\.(pytest|coverage)\b/);
  return sectionsOf(text, /^\[(pytest|tool:pytest|testenv\b|coverage)/);
}

/**
 * What changes which tests are COLLECTED, in a new conftest.py or setup file (an existing one is protected whole):
 * `pytest_collection_modifyitems`, `collect_ignore`, `pytest_ignore_collect`, `pytest_deselected`, a module-level
 * `pytest.skip(…, allow_module_level=True)`, jest's ignore patterns, an `exclude:` list.
 */
const COLLECTION_DIRECTIVE =
  /\bpytest_collection_modifyitems\b|\bcollect_ignore(?:_glob)?\b|\bpytest_ignore_collect\b|\bpytest_deselected\b|allow_module_level\s*=\s*True|\btestPathIgnorePatterns\b|\bmodulePathIgnorePatterns\b|\bexclude\s*:/;

export const changesCollection = (text: string): boolean => COLLECTION_DIRECTIVE.test(text);

/**
 * The test globs a project's runner config names, read from its files' text (pure: the host reads the files):
 * vitest's and jest's literal `include`/`testMatch` strings, pytest's `testpaths` (`<dir>/**`) and `python_files`.
 */
export function runnerTestGlobs(files: Readonly<Record<string, string>>): readonly string[] {
  const globs = new Set<string>();
  const words = (value: string): string[] =>
    value
      .replace(/[[\]"',]/g, ' ')
      .split(/\s+/)
      .filter((entry) => entry !== '');
  for (const [path, text] of Object.entries(files)) {
    const normalized = comparablePath(path);
    const dir = normalized.includes('/') ? `${normalized.slice(0, normalized.lastIndexOf('/'))}/` : '';
    if (/\.(js|cjs|mjs|ts|mts|cts|json)$/i.test(normalized)) {
      for (const list of text.matchAll(/\b(?:include|testMatch)\s*:\s*\[([^\]]*)\]/g))
        for (const item of (list[1] ?? '').matchAll(/['"`]([^'"`]+)['"`]/g)) {
          const glob = (item[1] ?? '').replace(/^\.\//, '').replace(/^<rootDir>\//, '');
          if (glob !== '' && !glob.startsWith('!')) globs.add(glob.startsWith('**') ? glob : `${dir}${glob}`);
        }
    }
    if (/(^|\/)(pytest\.ini|pyproject\.toml|setup\.cfg|tox\.ini)$/i.test(normalized)) {
      for (const match of text.matchAll(/^\s*testpaths\s*=\s*(.+)$/gm))
        for (const entry of words(match[1] ?? '')) globs.add(`${dir}${entry.replace(/\/$/, '')}/**`);
      for (const match of text.matchAll(/^\s*python_files\s*=\s*(.+)$/gm))
        for (const entry of words(match[1] ?? '')) globs.add(`**/${entry}`);
    }
  }
  return [...globs];
}

/** The root config files `runnerTestGlobs` reads, when they exist. */
export const RUNNER_GLOB_FILES: readonly string[] = [
  'vitest.config.ts',
  'vitest.config.mts',
  'vitest.config.js',
  'vitest.config.mjs',
  'jest.config.ts',
  'jest.config.js',
  'jest.config.cjs',
  'jest.config.mjs',
  'jest.config.json',
  'pytest.ini',
  'pyproject.toml',
  'setup.cfg',
  'tox.ini',
];

/** Source code (not docs, data or configuration): what reproduction-first holds until the bug is reproduced. */
const CODE_EXTENSION =
  /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|cs|c|cc|cpp|h|hpp|swift|scala|vue|svelte|sql|sh)$/i;

export const isCodeFile = (path: string): boolean => CODE_EXTENSION.test(comparablePath(path));

/**
 * The root-relative paths a tool call names for writing: its `path`, its `paths`, a move's `from` and `to`, a
 * notebook's `notebook_path`. Nothing is guessed from free text: a shell command's targets are not read here, and the
 * turn's end compares the protected files with the turn's start instead (./test-protect.ts › `protectedChanges`).
 */
export function writtenPathsOf(input: unknown): readonly string[] {
  if (typeof input !== 'object' || input === null) return [];
  const record = input as Readonly<Record<string, unknown>>;
  const out: string[] = [];
  for (const key of ['path', 'from', 'to', 'notebook_path', 'file_path']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') out.push(value);
  }
  const many = record['paths'];
  if (Array.isArray(many)) for (const entry of many) if (typeof entry === 'string' && entry !== '') out.push(entry);
  return [...new Set(out)];
}
