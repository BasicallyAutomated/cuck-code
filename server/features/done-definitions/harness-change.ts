/**
 * Harness changes (round two, A5.44; docs/architecture/quality-gate.md): the definition of done runs the project's
 * own scripts and configuration from the task's tree, so a task could turn its checks green by changing THEM instead
 * of the code: a `typecheck` script set to `exit 0`, a tsconfig that excludes the broken file, a narrower vitest
 * `include`, `passWithNoTests`, or a red test deleted or renamed so nothing selects it any more.
 *
 * Each such change is RED (the task can put it back) and is never counted as green. A change the task really needs
 * goes through the person (`propose_test_change`: once a PERSON approves the card, the files it names are no longer
 * red, ../sessions/session-verifier.ts › withHarnessCheck), or the model says why it cannot pass (the done gate's
 * `Cannot pass:` line). What counts, compared with the tree before the change:
 *  - package.json: a `typecheck`, `test` or `test:*` script that was there before, changed or removed (a new one is
 *    free), and its `jest`, `vitest`, `ava`, `mocha` sections (its dependencies are free to change);
 *  - tsconfig*.json and jsconfig*.json: `include`, `exclude`, `files`, `references`, `extends`, and the strictness
 *    options (`strict`, `noCheck`, `noImplicitAny`, `strictNullChecks`);
 *  - a test runner's own config file (vitest, jest, mocha, ava; pytest.ini, mypy.ini), any change;
 *  - pyproject.toml, setup.cfg and tox.ini: their pytest and mypy sections;
 *  - a test file that existed before and is gone now (deleted, or renamed away).
 */
import path from 'node:path';
import { stripJsonComments } from '../../../packages/agent-runtime/src/tools/files/syntax-gate.ts';
// One classifier with `propose_test_change`: whatever is a harness change here can be proposed on a card.
import { PY_CONFIG, RUNNER_CONFIG, TS_CONFIG } from '../../../packages/agent-runtime/src/tools/tests/check-config.ts';

const TEST_FILE =
  /(?:^|\/)(?:tests?|__tests__)\/.+\.(?:[cm]?[jt]sx?|py)$|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:test_[^/]+|[^/]+_test)\.py$/;

type Read = (file: string) => Promise<string | null>;

const parseJson = (text: string | null): Record<string, unknown> | null => {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(stripJsonComments(text));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const pick = (value: Record<string, unknown> | null, keys: readonly string[]): string =>
  JSON.stringify(keys.map((key) => value?.[key] ?? null));

/**
 * package.json: what about the checks changed, in words (empty: nothing): a test script that was there before,
 * changed (with its before and after) or gone, or a runner section. Its dependencies are free, so the words name the
 * real cause (test 5d, 2026-11-28: told only "package.json", the agent blamed the TypeScript dependency the task asked
 * for, when its own fix of the broken `test` script had tripped the check).
 */
function packageChanges(before: string | null, now: string | null): string[] {
  const was = parseJson(before);
  const is = parseJson(now);
  const scripts = (pkg: Record<string, unknown> | null): Record<string, unknown> =>
    (pkg?.['scripts'] ?? {}) as Record<string, unknown>;
  const tests = Object.keys(scripts(was)).filter(
    (name) => name === 'typecheck' || name === 'test' || name.startsWith('test:'),
  );
  const out: string[] = [];
  for (const name of tests) {
    const old = scripts(was)[name];
    const next = scripts(is)[name];
    if (old === next) continue;
    out.push(
      next === undefined
        ? `its \`${name}\` script was removed`
        : `its \`${name}\` script changed (${JSON.stringify(old)} -> ${JSON.stringify(next)})`,
    );
  }
  for (const runner of ['jest', 'vitest', 'ava', 'mocha'])
    if (JSON.stringify(was?.[runner] ?? null) !== JSON.stringify(is?.[runner] ?? null))
      out.push(`its \`${runner}\` section changed`);
  return out;
}

const packageChanged = (before: string | null, now: string | null): boolean => packageChanges(before, now).length > 0;

function tsconfigHarness(text: string | null): string {
  const config = parseJson(text);
  const options = (config?.['compilerOptions'] ?? null) as Record<string, unknown> | null;
  return JSON.stringify([
    pick(config, ['include', 'exclude', 'files', 'references', 'extends']),
    pick(options, ['strict', 'noCheck', 'noImplicitAny', 'strictNullChecks']),
  ]);
}

/** The pytest and mypy sections of an INI or TOML file, as text. */
function pythonHarness(text: string | null): string {
  if (text === null) return '';
  const sections: string[] = [];
  let keep = false;
  for (const line of text.split('\n')) {
    const header = /^\s*\[([^\]]+)\]/.exec(line);
    if (header !== null) keep = /^(?:tool\.)?(?:pytest|mypy)\b|^tool:pytest$/.test(header[1]?.trim() ?? '');
    if (keep) sections.push(line.trimEnd());
  }
  return sections.join('\n');
}

/** Whether a change to `file` (before → now) is a harness change; null when nothing about the file counts. */
function harnessOf(file: string): ((before: string | null, now: string | null) => boolean) | null {
  const name = path.posix.basename(file);
  const by = (of: (text: string | null) => string) => (before: string | null, now: string | null) =>
    of(before) !== of(now);
  if (name === 'package.json') return packageChanged;
  if (TS_CONFIG.test(file)) return by(tsconfigHarness);
  if (RUNNER_CONFIG.test(file)) return by((text) => text ?? '');
  if (PY_CONFIG.test(file)) return by(pythonHarness);
  return null;
}

/** The harness changes among `changedPaths`, one line each (empty: none). */
export async function harnessChanges(
  changedPaths: readonly string[],
  readNow: Read,
  readBefore: Read,
): Promise<readonly string[]> {
  const found: string[] = [];
  for (const file of changedPaths) {
    const of = harnessOf(file);
    if (of !== null) {
      const before = await readBefore(file);
      const now = await readNow(file);
      if (before !== null && of(before, now)) {
        const what = path.posix.basename(file) === 'package.json' ? packageChanges(before, now) : [];
        found.push(`${file}: the checks' own configuration changed${what.length === 0 ? '' : ` (${what.join('; ')})`}`);
      }
      continue;
    }
    if (TEST_FILE.test(file) && (await readNow(file)) === null && (await readBefore(file)) !== null)
      found.push(`${file}: a test that existed before is gone (deleted or renamed)`);
  }
  return found;
}

/** The reason a harness change carries, for the model. */
export const harnessReason = (line: string): string =>
  `harness change: ${line}. Put it back; if the task really needs it, propose it to the person ` +
  '(propose_test_change, naming this file): until the person approves that card, a change to the checks is never ' +
  'counted as green. If the check itself was broken (it ' +
  'failed before running any test, or ran none), propose the fix with propose_test_change, saying what failed and ' +
  'how the change makes the same tests run; never leave it broken';
