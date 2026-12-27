/**
 * check:generators — proves the generators keep the tree green, in throwaway copies of the working tree (outside
 * the repo; the working tree itself is never touched). It names no existing feature: what it removes is read from
 * config/features.ts, so it keeps working whichever features a team keeps.
 *   1. generate: new:feature tasks-demo (--after the first feature, --priority), new:endpoint (a POST on it),
 *      three components: --category data (its default section), --dir Chat --section <new section> --no-css, and
 *      --section inputs (category implied); workbench:place moves the first workbench module to a tab; then the
 *      new tab's card gets its hand-written block (new:feature leaves it a TODO that the docs gate rejects, as it
 *      must: a person writes it)                                                                → all gates
 *   2. remove what was generated: the tree must be byte-identical to the original (so no gates are needed)
 *   3. every removable feature (FEATURES minus chat and settings), each removed alone in its own copy, and all of
 *      them removed one after the other in one more copy (a chat-only app), in parallel → typecheck, ESLint,
 *      Stylelint, Prettier, the docs check (doc passages naming a tab's files are tagged `<!-- feature: <id> -->`,
 *      so feature:remove takes them along) and the size budgets (a production web build and check:size: removing a
 *      tab must need no budget edit); then the unit tests on that last copy (the representative removal)
 * Plus: a generator whose reader closes the pipe early (`| head`) exits cleanly.
 * Gates: typecheck, Stylelint, Prettier, the docs check and the size budgets in parallel, then ESLint alone (its
 * type-aware run is the biggest single process), then the unit tests (node + unit projects) alone. E2E is not run here
 * (AGENTS.md: run a generated feature's spec by hand).
 *
 * Load: on a busy machine (other agents, other lanes) it runs fewer removal copies at a time and caps the unit tests'
 * vitest workers, printing one line for each (the rule `pnpm verify` uses: scripts/lib/load.ts). GEN_COPIES=<n> and
 * VITEST_MAX_WORKERS=<n> fix them.
 *
 * A copy holds every tracked and untracked-but-not-ignored file (so uncommitted work is checked too) and links each
 * node_modules entry from the repo (its caches stay private to the copy; a workspace package's link points at the
 * copy's own package). Copies are deleted on success; on failure
 * their paths are printed so the files can be inspected (delete them afterwards).
 *
 * Usage: node scripts/gen/check-generators.ts [--keep] [--generate-only] [--existing a,b]
 *                                           [--stage generate|together|alone] [--alone-slice <k>/<n>]
 *   --generate-only  stage 1 without gates; keeps the copy (to inspect generated files)
 *   --existing       which features stage 3 removes (default: every removable one in config/features.ts)
 *   --stage          run one part of the check, for running it as parallel jobs (docs/ci-shards.md): `generate` is
 *                    stages 1 and 2 (and the closed-stdout check); `together` is stage 3's representative removal (all
 *                    of them in one copy) with its unit tests; `alone` is stage 3's single removals. The three
 *                    together are exactly the whole run (stagePlan).
 *   --alone-slice    with --stage alone: the k-th of n slices of the single removals (round-robin over the features)
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { machineLoad, planCopies, planVitestWorkers, pool } from '../lib/load.ts';
import { REPO_ROOT } from '../lib/paths.ts';
import { cardPath, withHandWritten } from '../map/card.ts';
import { guardPipes, out as log } from './lib/io.ts';
import { refreshDocs } from './lib/map.ts';
import { stringArrayItems } from './lib/text.ts';
import { WORKBENCH_FILE, workbenchEntries } from './lib/workbench.ts';

/** node_modules entries a copy keeps to itself (tool caches and build info). */
const PRIVATE_MODULES = new Set(['.cache', '.tmp', '.vite', '.vitest', '.eslintcache']);

/** Never removed by stage 3: chat is the core feature (feature:remove wants --force), settings a core surface. */
const KEEP = new Set(['chat', 'settings']);

/** A section name no real gallery section uses (stage 1 creates it, stage 2 must delete it again). */
const DEMO_SECTION = 'gen-check-demo';

/** The tab stage 1 generates, and the hand-written block its card gets (what its author would write). */
const DEMO_FEATURE = 'tasks-demo';
const DEMO_CARD = {
  Purpose:
    'A generated demo tab: one page that lists the items of its own API. It exists only inside check:generators.',
  Invariants: '- Its state is the one query of its API; nothing else is stored.',
  Gotchas: '- It is removed again by the same run: the tree must come back byte for byte.',
};

/** A workbench module moved by workbench:place in stage 1 and put back in stage 2 (the first in config/workbench.ts). */
interface Move {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

/** The first workbench module, to a tab (or, when it is one already, to Settings); none when no module is listed. */
function moveOf(tree: Tree): Move | null {
  const first = workbenchEntries(tree.get(WORKBENCH_FILE)?.toString('utf8') ?? '')[0];
  if (first === undefined) return null;
  return { id: first.id, from: first.placement, to: first.placement === 'tab' ? 'settings' : 'tab' };
}

const generate = (first: string, move: Move | null): readonly (readonly string[])[] => [
  ['new-feature.ts', DEMO_FEATURE, '--title', 'Tasks demo', '--after', first, '--priority', '15'],
  ['new-endpoint.ts', 'tasks-demo', 'createTasksDemoItem', '--method', 'POST', '--path', '/v1/tasks-demo/items'],
  ['new-component.ts', 'DemoThing', '--category', 'data'],
  ['new-component.ts', 'DemoChatThing', '--dir', 'Chat', '--section', DEMO_SECTION, '--category', 'chat', '--no-css'],
  ['new-component.ts', 'DemoInputThing', '--section', 'inputs'],
  ...(move === null ? [] : [['workbench-place.ts', move.id, move.to]]),
];
const removeGenerated = (move: Move | null): readonly (readonly string[])[] => [
  ...(move === null ? [] : [['workbench-place.ts', move.id, move.from]]),
  ['remove-component.ts', 'DemoInputThing'],
  ['remove-component.ts', 'DemoChatThing'],
  ['remove-component.ts', 'DemoThing'],
  ['remove-feature.ts', 'tasks-demo'],
];

interface Gate {
  readonly label: string;
  /** Run one after the other; the gate fails at the first that does. */
  readonly steps: readonly (readonly string[])[];
  /** A vitest run: `--maxWorkers` follows the machine's load (scripts/lib/load.ts). */
  readonly vitest?: boolean;
}
const TYPECHECK: Gate = { label: 'typecheck', steps: [['pnpm', 'exec', 'tsc', '-b']] };
/**
 * Through `pnpm lint` (scripts/lint.ts): the whole tree in four parts one after the other, each with the heap that
 * script gives ESLint (a part peaks at about 6 GB; the whole tree in one run sat at its 8 GB ceiling and took three
 * times as long). It runs after the parallel gates, alone, so a copy's peak is ESLint's or the others' together,
 * never both. No `--cache`: every copy is fresh, so there is nothing to reuse.
 */
const ESLINT: Gate = { label: 'eslint', steps: [['pnpm', 'run', '--silent', 'lint']] };
const STYLELINT: Gate = { label: 'stylelint', steps: [['pnpm', 'run', '--silent', 'lint:css']] };
const PRETTIER: Gate = {
  label: 'prettier',
  steps: [['pnpm', 'exec', 'prettier', '--check', '.', '--log-level', 'warn']],
};
const DOCS: Gate = { label: 'docs', steps: [['pnpm', 'run', '--silent', 'check:docs']] };
/** The production web build against config/budgets.ts: a removal or a new tab must fit without a budget edit. */
const SIZE: Gate = {
  label: 'size',
  steps: [
    ['pnpm', 'exec', 'vite', 'build', '--mode', 'web', '--logLevel', 'error'],
    ['node', 'scripts/check-size.ts'],
  ],
};
/** Run after the others, alone: some unit tests time hot paths and flake on a machine busy linting. */
const UNIT_TESTS: Gate = {
  label: 'unit tests',
  steps: [['pnpm', 'exec', 'vitest', 'run', '--project', 'node', '--project', 'unit']],
  vitest: true,
};
const STATIC_GATES = [TYPECHECK, STYLELINT, PRETTIER, DOCS, SIZE];
const ALL_GATES = { parallel: STATIC_GATES, after: [ESLINT, UNIT_TESTS] };
/** After removing one feature: the static gates (the unit tests run once, after removing them all). */
const FAST_GATES = { parallel: STATIC_GATES, after: [ESLINT] };

const seconds = (since: number): string => `${((Date.now() - since) / 1000).toFixed(1)}s`;

/** The files, read once at the start: every copy (and the round-trip check) uses this snapshot, not the live tree. */
export type Tree = ReadonlyMap<string, Buffer>;

/** The working tree's files: tracked + untracked, minus ignored and minus deleted-but-uncommitted ones. */
export function snapshot(root: string): Tree {
  const listed = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  // Skip `.claude/` (local agent settings and agent worktrees: nested repos that ls-files lists as a directory)
  // and anything that is not a regular file (a nested repo, a submodule).
  const files = [...new Set(listed.stdout.split('\0').filter(Boolean))].filter(
    (rel) => !rel.startsWith('.claude/') && existsSync(path.join(root, rel)) && statSync(path.join(root, rel)).isFile(),
  );
  return new Map(files.map((rel) => [rel, readFileSync(path.join(root, rel))]));
}

/**
 * Mirrors a node_modules directory into a copy, one link per entry (a scope's entries one by one). A link to a
 * workspace package (`@cuckcode/ui` → packages/ui) points at the COPY's package, so the copy's own edits are what
 * resolves; everything else links back to the repo's install.
 */
function linkModules(from: string, to: string, copy: string, skip: ReadonlySet<string>): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from)) {
    if (skip.has(entry)) continue;
    const source = path.join(from, entry);
    if (entry.startsWith('@')) {
      linkModules(source, path.join(to, entry), copy, new Set());
      continue;
    }
    let real: string;
    try {
      real = realpathSync(source);
    } catch {
      real = source; // a dangling link: link it as it is
    }
    const inRepo = path.relative(REPO_ROOT, real);
    const workspace = !inRepo.startsWith('..') && !inRepo.split(path.sep).includes('node_modules');
    symlinkSync(workspace ? path.join(copy, inRepo) : source, path.join(to, entry));
  }
}

/** A fresh copy of `tree` with node_modules linked; registered in `copies` so failures can print it. */
export function makeCopy(tree: Tree, copies: string[], prefix = 'check-generators-'): string {
  const target = mkdtempSync(path.join(os.tmpdir(), prefix));
  copies.push(target);
  for (const [rel, content] of tree) {
    const to = path.join(target, rel);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, content);
  }
  linkModules(path.join(REPO_ROOT, 'node_modules'), path.join(target, 'node_modules'), target, PRIVATE_MODULES);
  // Workspace packages (pnpm-workspace.yaml: packages/*, site, server) keep their own dependencies in their own
  // node_modules: the CLI's ink and esbuild, the reference backend's fastify, kysely and pg are not in the root's, so
  // a copy that typechecks them (`tsc -b` builds server/ too) needs those links as well.
  const packages = path.join(REPO_ROOT, 'packages');
  const workspaces = [
    ...(existsSync(packages) ? readdirSync(packages).map((name) => path.join('packages', name)) : []),
    'site',
    'server',
  ];
  for (const dir of workspaces) {
    const own = path.join(REPO_ROOT, dir, 'node_modules');
    if (!existsSync(own) || !existsSync(path.join(target, dir))) continue;
    linkModules(own, path.join(target, dir, 'node_modules'), target, new Set());
  }
  return target;
}

/** Writes the demo tab's hand-written card block (new:feature leaves a TODO the docs gate rejects), then the map. */
function writeDemoCard(copy: string): void {
  const file = path.join(copy, cardPath(DEMO_FEATURE));
  writeFileSync(file, withHandWritten(readFileSync(file, 'utf8'), DEMO_CARD));
  refreshDocs(copy, () => undefined);
  log(`  ok  generate: wrote the Purpose, Invariants and Gotchas of ${cardPath(DEMO_FEATURE)}`);
}

/** Generate-then-remove must be the identity: every original file is back byte for byte, nothing extra is left. */
function expectRoundTrip(tree: Tree, copy: string): void {
  const changed = [...tree].flatMap(([rel, content]) => {
    const now = path.join(copy, rel);
    return !existsSync(now) || !readFileSync(now).equals(content) ? [rel] : [];
  });
  const extra = ['src', 'tests', 'config', 'docs']
    .flatMap((dir) =>
      readdirSync(path.join(copy, dir), { recursive: true, encoding: 'utf8' }).map((rel) => `${dir}/${rel}`),
    )
    .filter((rel) => !tree.has(rel) && statSync(path.join(copy, rel)).isFile());
  if (changed.length > 0 || extra.length > 0) {
    throw new Error(
      `removing what was generated did not restore the tree:\n${[
        ...changed.map((rel) => `  changed: ${rel}`),
        ...extra.map((rel) => `  left behind: ${rel}`),
      ].join('\n')}`,
    );
  }
  log('  ok  remove generated: the tree is byte-identical to the original');
}

interface Result {
  readonly code: number;
  readonly output: string;
}

function run(command: readonly string[], cwd: string, closeStdout = false): Promise<Result> {
  return new Promise((resolve) => {
    const [bin = '', ...args] = command;
    const child = spawn(bin, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', CI: '' } });
    let output = '';
    if (closeStdout)
      child.stdout.destroy(); // the reader is gone, like `| head` after its lines
    else child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('close', (code) => {
      resolve({ code: code ?? 1, output });
    });
  });
}

function fail(label: string, result: Result): never {
  const tail = result.output.trimEnd().split('\n').slice(-60).join('\n');
  throw new Error(`${label} failed (exit ${String(result.code)}):\n${tail}`);
}

async function generators(stage: string, commands: readonly (readonly string[])[], cwd: string): Promise<void> {
  for (const [script = '', ...args] of commands) {
    const started = Date.now();
    const result = await run(['node', `scripts/gen/${script}`, ...args], cwd);
    const label = `${stage}: ${script} ${args.join(' ')}`;
    if (result.code !== 0) fail(label, result);
    log(`  ok  ${label} (${seconds(started)})`);
    for (const line of result.output.trimEnd().split('\n')) log(`        ${line}`);
  }
}

/** Runs a gate's steps in order, stopping at the first failure; a vitest step gets the load's `--maxWorkers`. */
async function runGate(gate: Gate, cwd: string): Promise<Result> {
  let output = '';
  for (const step of gate.steps) {
    let command = step;
    if (gate.vitest === true) {
      const plan = planVitestWorkers({
        ...machineLoad(),
        requested: process.env['VITEST_MAX_WORKERS'],
        gate: 'check:generators',
      });
      if (plan.notice !== null) log(plan.notice);
      if (plan.workers !== null) command = [...step, `--maxWorkers=${String(plan.workers)}`];
    }
    const result = await run(command, cwd);
    output += result.output;
    if (result.code !== 0) return { code: result.code, output };
  }
  return { code: 0, output };
}

async function gates(
  stage: string,
  cwd: string,
  set: { readonly parallel: readonly Gate[]; readonly after?: readonly Gate[] },
): Promise<void> {
  const started = Date.now();
  const results = await Promise.all(
    set.parallel.map(async (gate) => {
      const began = Date.now();
      const result = await runGate(gate, cwd);
      return { gate, result, took: seconds(began) };
    }),
  );
  for (const { gate, result, took } of results) {
    log(`  ${result.code === 0 ? 'ok  ' : 'FAIL'} ${stage}: ${gate.label} (${took})`);
  }
  const failed = results.find(({ result }) => result.code !== 0);
  if (failed) fail(`${stage}: ${failed.gate.label}`, failed.result);
  for (const gate of set.after ?? []) {
    const began = Date.now();
    const result = await runGate(gate, cwd);
    log(`  ${result.code === 0 ? 'ok  ' : 'FAIL'} ${stage}: ${gate.label} (${seconds(began)})`);
    if (result.code !== 0) fail(`${stage}: ${gate.label}`, result);
  }
  log(`  gates green after ${stage} (${seconds(started)})`);
}

/** A generator whose reader has gone (`pnpm new:component … | head`) must still exit 0, without an EPIPE crash. */
async function expectPipeSafe(cwd: string): Promise<void> {
  const result = await run(['node', 'scripts/gen/new-component.ts', '--help'], cwd, true);
  if (result.code !== 0 || result.output.includes('EPIPE')) fail('new:component --help with a closed stdout', result);
  log('  ok  a closed stdout (| head) does not crash a generator');
}

/** Removes `ids` one after the other in a fresh copy and runs `set` there; returns the copy (deleted unless `keep`). */
async function removeAndCheck(
  label: string,
  ids: readonly string[],
  tree: Tree,
  copies: string[],
  set: { readonly parallel: readonly Gate[]; readonly after?: readonly Gate[] },
  keep = false,
): Promise<string> {
  const copy = makeCopy(tree, copies);
  await generators(
    label,
    ids.map((id) => ['remove-feature.ts', id]),
    copy,
  );
  await gates(label, copy, set);
  if (!keep) {
    rmSync(copy, { recursive: true, force: true });
    copies.splice(copies.indexOf(copy), 1);
  }
  return copy;
}

export type Stage = 'generate' | 'together' | 'alone';
export const STAGES: readonly Stage[] = ['generate', 'together', 'alone'];

export interface StagePlan {
  /** Stages 1 and 2 (generate, gates, remove generated, byte-identical round trip) and the closed-stdout check. */
  readonly generate: boolean;
  /** The representative removal: these features removed one after the other in one copy, then the unit tests. */
  readonly together: readonly string[];
  /** The single removals, each in its own copy (static gates only). */
  readonly alone: readonly string[];
}

/**
 * What one run checks. With no stage, everything. `together` is every removable feature (with one, that one, whose
 * single removal is then the representative); `alone` is each feature removed alone, which with one feature is the
 * representative already. So `generate` + `together` + every slice of `alone` is the whole run, copy for copy.
 */
export function stagePlan(
  removable: readonly string[],
  stage?: Stage,
  slice: { readonly index: number; readonly count: number } = { index: 1, count: 1 },
): StagePlan {
  const alone = removable.length > 1 ? removable.filter((_, i) => i % slice.count === slice.index - 1) : [];
  return {
    generate: stage === undefined || stage === 'generate',
    together: stage === undefined || stage === 'together' ? removable : [],
    alone: stage === undefined || stage === 'alone' ? alone : [],
  };
}

/** Parses `--alone-slice <k>/<n>` (1 ≤ k ≤ n). */
export function parseSlice(text: string): { readonly index: number; readonly count: number } {
  const match = /^(\d+)\/(\d+)$/.exec(text);
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (match === null || index < 1 || count < 1 || index > count)
    throw new Error(`check:generators: --alone-slice takes <k>/<n> with 1 ≤ k ≤ n, not '${text}'`);
  return { index, count };
}

async function main(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      keep: { type: 'boolean', default: false },
      'generate-only': { type: 'boolean', default: false },
      existing: { type: 'string' },
      stage: { type: 'string' },
      'alone-slice': { type: 'string' },
    },
  });
  const stage = values.stage as Stage | undefined;
  if (stage !== undefined && !STAGES.includes(stage))
    throw new Error(`check:generators: --stage takes ${STAGES.join(', ')}, not '${String(values.stage)}'`);
  if (values['alone-slice'] !== undefined && stage !== 'alone')
    throw new Error('check:generators: --alone-slice needs --stage alone');
  const slice = values['alone-slice'] === undefined ? undefined : parseSlice(values['alone-slice']);
  const started = Date.now();
  const copies: string[] = [];
  let ok = false;
  try {
    const tree = snapshot(REPO_ROOT);
    const features = stringArrayItems(
      tree.get('config/features.ts')?.toString('utf8') ?? '',
      'FEATURES',
      'config/features.ts',
    );
    const removable = values.existing?.split(',').filter(Boolean) ?? features.filter((id) => !KEEP.has(id));
    const todo = stagePlan(removable, stage, slice);
    if (stage !== undefined)
      log(
        `check:generators: stage ${stage}${slice === undefined ? '' : ` (slice ${String(slice.index)} of ${String(slice.count)})`}: ` +
          `${todo.generate ? 'generate + round trip; ' : ''}together [${todo.together.join(', ')}]; alone [${todo.alone.join(', ')}]`,
      );
    if (todo.generate) {
      const copy = makeCopy(tree, copies);
      log(`check:generators: ${String(tree.size)} files copied to ${copy} (${seconds(started)})`);
      await expectPipeSafe(copy);
      const move = moveOf(tree);
      await generators('generate', generate(features[0] ?? 'chat', move), copy);
      writeDemoCard(copy);
      if (values['generate-only']) {
        values.keep = true; // Debugging: the copy with the generated files, no gates.
        ok = true;
        return;
      }
      await gates('generate', copy, ALL_GATES);
      await generators('remove generated', removeGenerated(move), copy);
      expectRoundTrip(tree, copy);
      rmSync(copy, { recursive: true, force: true });
      copies.splice(copies.indexOf(copy), 1);
    }

    // The representative removal: all of them, leaving a chat-only app (every test must hold for any FEATURES
    // list, a single tab included). It also runs the unit tests, alone afterwards (see UNIT_TESTS).
    const all = todo.together;
    log(
      `check:generators: removing ${todo.alone.join(', ') || 'none'} each alone, and ${all.join(', ') || 'none'} together`,
    );
    const removals = [
      ...(all.length > 0
        ? [
            () =>
              removeAndCheck(
                all.length > 1 ? 'remove all' : `remove ${all.join('')}`,
                all,
                tree,
                copies,
                FAST_GATES,
                true,
              ),
          ]
        : []),
      ...todo.alone.map((id) => () => removeAndCheck(`remove ${id}`, [id], tree, copies, FAST_GATES)),
    ];
    // Each copy runs its static gates at once: on a busy machine, fewer copies at a time.
    const plan = planCopies(
      { ...machineLoad(), requested: process.env['GEN_COPIES'] },
      removals.length,
      FAST_GATES.parallel.length,
    );
    if (plan.notice !== null) log(plan.notice);
    const done = await pool(removals, plan.workers ?? removals.length);
    const representative = all.length > 0 ? done[0] : undefined;
    if (representative !== undefined) {
      await gates(`remove ${all.join(', ')}`, representative, { parallel: [], after: [UNIT_TESTS] });
    }
    ok = true;
    log(`check:generators: green in ${seconds(started)}`);
  } finally {
    if (ok && !values.keep) for (const copy of copies) rmSync(copy, { recursive: true, force: true });
    else for (const copy of copies) log(`check:generators: a copy is kept at ${copy} (delete it when done)`);
  }
}

if (import.meta.main) {
  guardPipes();
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`check:generators: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
