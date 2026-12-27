/**
 * verify-done's checks (A2b.3, A2b.4): the definition-of-done verifier against real test jobs on a real tree. Each
 * check takes the implementations (`Impl`), so a mutant (./done-mutants.ts) swaps exactly one and must make it fail.
 */
import type { DoneDefinition } from '../../../packages/agent-runtime/src/contract/done.ts';
import {
  closeTask,
  createDoneVerifier,
  textMutator,
  type DoneVerifier,
  type DoneVerifierDeps,
  type Mutator,
  type VerifierWorkspace,
} from '../../../packages/agent-runtime/src/verifier/index.ts';
import {
  CLAMP,
  definition,
  makeDoneWorld,
  STRONG_TEST,
  TEST_COMMAND,
  WEAK_TEST,
  type DoneWorld,
} from './done-fixture.ts';

export class CheckFailed extends Error {}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailed(message);
}

export interface Impl {
  /** Builds the verifier from its deps (the real one: `createDoneVerifier`). */
  readonly verifier: (deps: DoneVerifierDeps) => DoneVerifier;
  readonly mutator: Mutator;
  /** The workspace over the world's tree (the real one: the server runner's worktree workspace). */
  readonly workspace: (world: DoneWorld) => VerifierWorkspace;
}

export const REAL: Impl = {
  verifier: (deps) => createDoneVerifier(deps),
  mutator: textMutator,
  workspace: (world) => world.workspace,
};

const signal = (): AbortSignal => AbortSignal.timeout(120_000);

/** A definition source a person edits while the task runs. */
function editable(initial: DoneDefinition) {
  let current = initial;
  return {
    read: () => Promise.resolve(current),
    set(next: DoneDefinition) {
      current = next;
    },
  };
}

function verifierFor(world: DoneWorld, impl: Impl, read: () => Promise<DoneDefinition | null>): DoneVerifier {
  return impl.verifier({
    definition: read,
    commands: world.commands,
    workspace: impl.workspace(world),
    preview: null,
    invariants: () => Promise.resolve([]),
    mutator: impl.mutator,
    now: Date.now,
  });
}

async function inWorld(run: (world: DoneWorld) => Promise<void>): Promise<void> {
  const world = await makeDoneWorld();
  try {
    await run(world);
  } finally {
    await world.dispose();
  }
}

const TESTS = { kind: 'tests', id: 'tests', command: TEST_COMMAND, filter: null } as const;
const BUILD = { kind: 'build', id: 'build', command: 'node --check src/add.mjs' } as const;
const LINT = { kind: 'command', id: 'lint', label: 'Lint', command: 'node lint.mjs', expectExit: 0 } as const;

/** A2b.3: done only when every check passes; a failing one returns the task with the report. */
async function doneOnlyWhenAllPass(impl: Impl = REAL): Promise<void> {
  await inWorld(async (world) => {
    await world.write('src/add.mjs', 'export const add = (a, b) => a + b; // TODO: overflow\n');
    const source = editable(definition(1, [TESTS, BUILD, LINT]));
    const task = world.task(['src/add.mjs'], []);
    const first = await closeTask(verifierFor(world, impl, source.read), task, signal());
    assert(first.state === 'returned', `a failing lint still closed the task (${first.state})`);
    const lint = first.verdict.report.results.find((result) => result.checkId === 'lint');
    assert(lint?.outcome === 'failed', `the report does not say the lint failed: ${JSON.stringify(lint)}`);
    const tests = first.verdict.report.results.find((result) => result.checkId === 'tests');
    assert(tests?.outcome === 'passed', `the passing tests were not reported as passed: ${JSON.stringify(tests)}`);
    assert(first.message.includes('"lint"'), `the returned task's message does not name the lint: ${first.message}`);
    // Negative control: with the verifier skipped (nothing checks), this very tree would close.
    const skipped: DoneVerifier = {
      verify: (t) =>
        Promise.resolve({
          reasons: [],
          report: { ...first.verdict.report, changedPaths: t.changedPaths, agrees: true },
        }),
    };
    assert((await closeTask(skipped, task, signal())).state === 'done', 'the negative control did not close');
    await world.write('src/add.mjs', 'export const add = (a, b) => a + b;\n');
    const second = await closeTask(verifierFor(world, impl, source.read), task, signal());
    assert(
      second.state === 'done',
      `every check passes and the task did not close: ${second.verdict.reasons.join('; ')}`,
    );
  });
}

/** A2b.3: a definition changed mid-task is the one the next check runs. */
async function midTaskChange(impl: Impl = REAL): Promise<void> {
  await inWorld(async (world) => {
    const source = editable(definition(1, [TESTS, { ...LINT, command: 'node -e "process.exit(3)"' }]));
    const verifier = verifierFor(world, impl, source.read);
    const task = world.task(['src/add.mjs'], []);
    const first = await closeTask(verifier, task, signal());
    assert(first.state === 'returned', 'version 1 (a command that exits 3) closed the task');
    assert(first.verdict.report.definitionVersion === 1, 'the first check did not run version 1');
    // A person edits the definition while the task is open: the command's exit 3 is now what passes.
    source.set(definition(2, [TESTS, { ...LINT, command: 'node -e "process.exit(3)"', expectExit: 3 }]));
    const second = await closeTask(verifier, task, signal());
    assert(
      second.verdict.report.definitionVersion === 2,
      `the next check ran v${String(second.verdict.report.definitionVersion)}`,
    );
    assert(
      second.state === 'done',
      `version 2 passes and the task did not close: ${second.verdict.reasons.join('; ')}`,
    );
  });
}

async function withClamp(world: DoneWorld, weak: boolean) {
  await world.write('src/clamp.mjs', CLAMP);
  await world.write('src/clamp.test.mjs', STRONG_TEST);
  if (weak) await world.write('src/clamp.weak.test.mjs', WEAK_TEST);
  const added = weak ? ['src/clamp.test.mjs', 'src/clamp.weak.test.mjs'] : ['src/clamp.test.mjs'];
  return world.task(['src/clamp.mjs', ...added], added);
}

/** A2b.4: a new test that passes either way is reported as proving nothing, and blocks done. */
async function provesNothingBlocks(impl: Impl = REAL): Promise<string> {
  let note = '';
  await inWorld(async (world) => {
    const source = editable(definition(1, [TESTS], { mutation: true }));
    const task = await withClamp(world, true);
    const out = await closeTask(verifierFor(world, impl, source.read), task, signal());
    const mutation = out.verdict.report.mutation;
    assert(mutation !== null && mutation.skipped === null, `mutation testing did not run: ${JSON.stringify(mutation)}`);
    assert(mutation.planted >= 2, `only ${String(mutation.planted)} mutants were planted`);
    assert(
      mutation.provesNothing.length === 1 && mutation.provesNothing[0] === 'src/clamp.weak.test.mjs',
      `the weak test is not reported as proving nothing: ${JSON.stringify(mutation.provesNothing)}`,
    );
    assert(mutation.caught > 0, 'the strong test caught no mutant');
    assert(out.state === 'returned', 'a test that proves nothing did not block done');
    assert((await world.read('src/clamp.mjs')) === CLAMP, 'the planted mutants were not removed from the code');
    // The strong test alone: every new test caught a mutant, so the task closes.
    const strong = world.task(['src/clamp.mjs', 'src/clamp.test.mjs'], ['src/clamp.test.mjs']);
    const done = await closeTask(verifierFor(world, impl, source.read), strong, signal());
    assert(done.state === 'done', `the strong test alone did not close the task: ${done.verdict.reasons.join('; ')}`);
    note = `planted ${String(mutation.planted)}, caught ${String(mutation.caught)}, proves nothing: ${mutation.provesNothing.join(', ')}`;
  });
  return note;
}

/** A2b.4, the mutator mutated: a verifier that planted nothing cannot pass a task that added tests. */
async function plantsNothingIsCaught(impl: Impl = REAL): Promise<void> {
  await inWorld(async (world) => {
    const source = editable(definition(1, [TESTS], { mutation: true }));
    const task = await withClamp(world, false);
    const barren: Impl = { ...impl, mutator: () => [] };
    const out = await closeTask(verifierFor(world, barren, source.read), task, signal());
    assert(out.state === 'returned', 'a verifier that planted nothing passed the task');
    assert(
      out.verdict.reasons.some((reason) => reason.includes('no mutant could be planted')),
      `the reason does not say nothing was planted: ${out.verdict.reasons.join('; ')}`,
    );
  });
}

/** A2b.4: the tree is exactly as the task left it after mutation testing (every original written back). */
async function treeRestored(impl: Impl = REAL): Promise<void> {
  await inWorld(async (world) => {
    const source = editable(definition(1, [TESTS], { mutation: true }));
    const task = await withClamp(world, false);
    const before = world.status();
    const out = await closeTask(verifierFor(world, impl, source.read), task, signal());
    assert(world.status() === before, `the tree changed under mutation testing:\n${world.status()}`);
    assert((await world.read('src/clamp.mjs')) === CLAMP, 'src/clamp.mjs is not the task’s own code');
    assert(out.state === 'done', `the strong test did not close the task: ${out.verdict.reasons.join('; ')}`);
  });
}

export const CHECKS = {
  doneOnlyWhenAllPass,
  midTaskChange,
  provesNothingBlocks,
  plantsNothingIsCaught,
  treeRestored,
} satisfies Readonly<Record<string, (impl?: Impl) => Promise<unknown>>>;

export type CheckName = keyof typeof CHECKS;
