/**
 * verify-project-import (ledger A2d.1–A2d.10; DESIGN.md § Verification). The checks are the `check:` tests of
 * server/features/imports/local.test.ts (the app's import pipeline on SQLite) and the import screen's states in
 * tests/unit/features/code/import-view.test.tsx (the job, the report, "Import again", the blocks step); the archived
 * server mode's suites (imports, pipeline, report, hooks, session, blocks, worker-import) live on `archive/server-mode`
 * with their mutants. Each
 * check then has a MUTANT: a real edit of the shipped source that weakens exactly its claim, made in a copy of the
 * folder at the same depth (so the copy's relative imports resolve to its own mutated files). Every mutant must make
 * its check fail, or the check proves nothing.
 *
 *   node scripts/verify/project-import.ts [--json <file>] [--keep]
 *
 * Needs git (the server tests run on SQLite). Run it through
 * `heavy`/`rq` (vitest is a test run). The mutant copies are removed at the end, also on failure or Ctrl-C.
 */
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(import.meta.dirname, '../..');

interface Mutant {
  readonly id: string;
  /** The check it must break: the start of a test's title. */
  readonly check: string;
  readonly suite: 'server' | 'unit';
  /** File (inside the mutated folder) and exact text swaps; each `from` must occur exactly once. */
  readonly file: string;
  /** The server test file the check is in (default imports.test.ts). */
  readonly test?: string;
  readonly swaps: readonly (readonly [from: string, to: string])[];
}

const SERVER_DIR = 'server/features/imports';
const UI_DIR = 'src/features/code/views/import';
const UI_TEST = 'tests/unit/features/code/import-view.test.tsx';

const MUTANTS: readonly Mutant[] = [
  {
    id: 'ui-empty',
    check: 'empty:',
    suite: 'unit',
    file: 'ImportJobView.tsx',
    swaps: [['isEmpty={(data) => data.items.length === 0}', 'isEmpty={() => false}']],
  },
  {
    id: 'ui-progress',
    check: 'populated:',
    suite: 'unit',
    file: 'ImportJobView.tsx',
    swaps: [["{copying || item.phase === 'inventory' ? (", '{item.phase === "inventory" ? (']],
  },
  {
    // A2d.3: the form sends no blocks.
    id: 'ui-blocks',
    check: 'blocks:',
    suite: 'unit',
    file: 'ImportForm.tsx',
    swaps: [['projects.map((project) => ({ ...project, blocks: chosen.blocks }))', 'projects']],
  },
  {
    // A2d.1, local mode: the secret scan is skipped, so a planted value stays in the copy.
    id: 'local-scan-skipped',
    check: 'check: local-secrets',
    suite: 'server',
    test: 'local.test.ts',
    file: 'local.ts',
    swaps: [
      [
        'const scan = await scanProject(dir, options.dataFolder, signal);',
        'const scan = { secrets: [] as never[], edits: new Map<string, string | null>() };',
      ],
    ],
  },
  {
    // A2d.1, local mode: a found secret is dropped instead of moved into the vault.
    id: 'local-not-moved',
    check: 'check: local-secrets',
    suite: 'server',
    test: 'local.test.ts',
    file: 'local.ts',
    swaps: [['        await vault.put(ref, new Secret(secret.value));', '        void secret;']],
  },
  {
    // A2d.1, local mode: a refused import leaves its project row behind.
    id: 'local-drop-project',
    check: 'check: local-refused',
    suite: 'server',
    test: 'local.test.ts',
    file: 'local.ts',
    swaps: [['    store.dropProject(project.id);', '    void project;']],
  },
  {
    // A2d.1, local mode: the projects' own storage is accepted as a source.
    id: 'local-source-guard',
    check: 'check: local-refused',
    suite: 'server',
    test: 'local.test.ts',
    file: 'local.ts',
    swaps: [['  if (within(own, real) || within(real, own))', '  if (real === own + path.sep)']],
  },
  {
    id: 'ui-report',
    check: 'report populated:',
    suite: 'unit',
    file: 'ReportSection.tsx',
    swaps: [["const open = section.decision === 'pending';", 'const open = section.key.length > 0;']],
  },
];

interface Result {
  readonly file: string;
  readonly title: string;
  readonly passed: boolean;
}

/** Runs vitest on `filters` and answers every test's outcome (from its JSON report). */
async function vitest(project: 'server' | 'unit' | 'node', filters: readonly string[]): Promise<Result[]> {
  const scratch = await mkdtemp(path.join(tmpdir(), 'verify-import-'));
  const report = path.join(scratch, 'report.json');
  try {
    const ran = spawnSync(
      path.join(ROOT, 'node_modules/.bin/vitest'),
      ['run', '--project', project, '--maxWorkers=4', '--reporter=json', `--outputFile=${report}`, ...filters],
      { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'], env: process.env },
    );
    if (ran.error !== undefined) throw ran.error;
    const json = JSON.parse(await readFile(report, 'utf8')) as {
      testResults: { name: string; assertionResults: { title: string; status: string }[] }[];
    };
    return json.testResults.flatMap((file) =>
      file.assertionResults.map((test) => ({
        file: path.relative(ROOT, file.name),
        title: test.title,
        passed: test.status === 'passed',
      })),
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function makeMutant(mutant: Mutant): Promise<{ readonly dir: string; readonly testFile: string }> {
  const source = mutant.suite === 'server' ? SERVER_DIR : UI_DIR;
  const dir = `${source}-mutant-${mutant.id}`;
  await cp(path.join(ROOT, source), path.join(ROOT, dir), { recursive: true });
  const target = path.join(ROOT, dir, mutant.file);
  let text = await readFile(target, 'utf8');
  for (const [from, to] of mutant.swaps) {
    const count = text.split(from).length - 1;
    if (count !== 1) throw new Error(`mutant ${mutant.id}: "${from}" occurs ${String(count)} times in ${mutant.file}`);
    text = text.replace(from, to);
  }
  await writeFile(target, text);
  if (mutant.suite === 'server') return { dir, testFile: `${dir}/${mutant.test ?? 'imports.test.ts'}` };
  const testFile = UI_TEST.replace('.test.tsx', `-mutant-${mutant.id}.test.tsx`);
  const test = (await readFile(path.join(ROOT, UI_TEST), 'utf8')).replaceAll(UI_DIR, dir);
  await writeFile(path.join(ROOT, testFile), test);
  return { dir, testFile };
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { json: { type: 'string' }, keep: { type: 'boolean' } } });
  const made: string[] = [];
  const cleanup = async () => {
    if (values.keep === true) return;
    await Promise.all(made.map((entry) => rm(path.join(ROOT, entry), { recursive: true, force: true })));
  };
  process.once('SIGINT', () => {
    void cleanup().finally(() => process.exit(130));
  });
  try {
    const files = new Map<string, string>();
    for (const mutant of MUTANTS) {
      const { dir, testFile } = await makeMutant(mutant);
      made.push(dir);
      if (mutant.suite === 'unit') made.push(testFile);
      files.set(mutant.id, testFile);
    }
    // One run per project: the originals and every mutant copy together.
    const server = await vitest('server', [SERVER_DIR]);
    const unit = await vitest('unit', ['tests/unit/imports', 'tests/unit/features/code/import-view']);
    // The command line over the same pipeline (A2d.1, local mode): its own check, no mutant of its own.
    const cli = await vitest('node', ['packages/cli/test/local-import']);
    const all = [...server, ...unit, ...cli];
    const originals = all.filter((result) => !result.file.includes('-mutant-'));
    const failedOriginals = originals.filter((result) => !result.passed);
    const checks = originals.filter((result) => result.file.startsWith(`${SERVER_DIR}/`) || result.file === UI_TEST);
    const outcomes = MUTANTS.map((mutant) => {
      const targeted = all.filter(
        (result) => result.file === files.get(mutant.id) && result.title.startsWith(mutant.check),
      );
      const original = checks.find((result) => result.title.startsWith(mutant.check));
      return {
        mutant: mutant.id,
        check: original?.title ?? mutant.check,
        checkPassed: original?.passed ?? false,
        caught: targeted.length > 0 && targeted.every((result) => !result.passed),
      };
    });
    for (const outcome of outcomes) {
      process.stdout.write(
        `${outcome.checkPassed ? 'PASS' : 'FAIL'}  ${outcome.check}\n      mutant ${outcome.mutant}: ${outcome.caught ? 'caught' : 'NOT CAUGHT'}\n`,
      );
    }
    for (const result of failedOriginals) process.stdout.write(`FAIL  ${result.file} › ${result.title}\n`);
    const ok = failedOriginals.length === 0 && outcomes.every((outcome) => outcome.checkPassed && outcome.caught);
    process.stdout.write(
      `\nverify-project-import: ${String(originals.filter((result) => result.passed).length)}/${String(originals.length)} tests passed; ` +
        `${String(outcomes.filter((outcome) => outcome.caught).length)}/${String(outcomes.length)} mutants caught — ${ok ? 'OK' : 'FAILED'}\n`,
    );
    if (values.json !== undefined) {
      await writeFile(values.json, `${JSON.stringify({ ok, outcomes, failedOriginals }, null, 2)}\n`);
    }
    return ok ? 0 : 1;
  } finally {
    await cleanup();
  }
}

process.exitCode = await main();
