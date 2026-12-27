/**
 * verify-lanes' integrator checks (A2b.9; DESIGN § Merging: a queue and an integrator), against real git and real
 * `node --test` gates in a temp repository (./lanes-fixture.ts):
 *
 *   integratorStarts  the integrator joins the directory once a project has more than one open lane, and leaves it
 *   trivialConflict   two lanes adding lines at the same spot: the integrator resolves it, the gate passes, main moves
 *   realConflict      two lanes changing one line: back to the lane's agent with the hunks; the second time, a person
 *   mainMoved         every open lane hears "main moved to <sha>" (log and inbox), and each clean one is rebased
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Escalation, Integrator } from '../../../server/features/lanes/integrator/integrator.ts';
import { IntegratorSupervisor } from '../../../server/features/lanes/integrator/integrator.ts';
import type { MergeGate } from '../../../server/features/lanes/queue.ts';
import {
  git,
  makeWorld,
  PROJECT,
  REAL,
  TEST_COMMAND,
  twoLanes,
  type Implementations,
  type World,
} from './lanes-fixture.ts';
import { CheckFailed } from './lanes-checks.ts';

function must(condition: boolean, message: string): asserts condition {
  if (!condition) throw new CheckFailed(message);
}

async function withWorld(impl: Implementations, run: (world: World) => Promise<void>): Promise<void> {
  const world = await makeWorld(impl);
  try {
    await run(world);
  } finally {
    await world.dispose();
  }
}

/** The full gate: the project's tests on a snapshot of the merged commit. */
export function testGate(world: World): MergeGate {
  return async (commit) => {
    const dir = await world.git.snapshot(commit);
    try {
      const job = await world.tests.settled(
        (
          await world.tests.start({
            projectId: PROJECT,
            sessionId: null,
            laneId: null,
            worktree: dir,
            branch: commit,
            base: 'main',
            command: TEST_COMMAND,
            targeted: false,
            label: 'merge gate',
          })
        ).id,
      );
      return { passed: job.status === 'passed', summary: `${String(job.summary?.failed ?? 0)} failed` };
    } finally {
      await world.git.dropSnapshot(dir);
    }
  };
}

function integratorOf(world: World, impl: Implementations, escalations: Escalation[] = []): Integrator {
  return new impl.Integrator({
    projectId: PROJECT,
    lanes: world.lanes,
    store: world.store,
    coordination: world.coordination,
    queue: world.queue(testGate(world), true),
    personId: 'ada',
    onEscalate: (escalation) => escalations.push(escalation),
  });
}

async function commitIn(world: World, tree: string, file: string, text: string, message: string): Promise<void> {
  await writeFile(path.join(tree, file), text);
  await world.git.commit({ worktree: tree, message, paths: null, trailers: {} });
}

const main = (world: World): string => git(world.root, 'rev-parse', 'main').trim();
const show = (world: World, file: string): string => git(world.root, 'show', `main:${file}`);
const events = (world: World, session: string): string =>
  world.coordination
    .drain(session)
    .filter((item) => item.kind === 'event')
    .map((item) => item.text)
    .join('\n');

/** 1. The integrator is started once a project has more than one open lane, and stops when it has one. */
export async function integratorStarts(impl: Implementations = REAL): Promise<void> {
  await withWorld(impl, async (world) => {
    const supervisor = new IntegratorSupervisor({ lanesOf: () => world.lanes, make: () => integratorOf(world, impl) });
    const first = await world.lanes.open({
      projectId: PROJECT,
      title: 'solo',
      branch: 'lane/solo',
      claims: [],
      mode: 'ask',
      workers: [],
      openedBy: null,
    });
    must((await supervisor.ensure(PROJECT)) === null, 'an integrator started for a project with one lane');
    must(world.coordination.agent(`integrator:${PROJECT}`) === undefined, 'the integrator is in the directory early');
    await twoLanes(world, { a: [], b: [] });
    const started = await supervisor.ensure(PROJECT);
    must(started !== null, 'no integrator for a project with three open lanes');
    const entry = world.coordination.agent(started.sessionId);
    must(entry?.name === 'integrator', 'the integrator is not in the agent directory');
    must(
      (await world.coordination.listAgents('sa')).some((agent) => agent.name === 'integrator'),
      'a lane agent cannot see the integrator',
    );
    for (const lane of await world.store.listByProject(PROJECT)) {
      if (lane.id !== first.lane.id) await world.lanes.abandon(lane.id);
    }
    must((await supervisor.ensure(PROJECT)) === null, 'the integrator kept running for one lane');
    must(world.coordination.agent(started.sessionId) === undefined, 'a stopped integrator stayed in the directory');
  });
}

/** 2. Two lanes adding different lines at the same spot: the integrator resolves it, the gate passes, main moves. */
export async function trivialConflict(impl: Implementations = REAL): Promise<void> {
  await withWorld(impl, async (world) => {
    const { a, b } = await twoLanes(world, { a: ['src/words.mjs'], b: ['src/words.mjs'] });
    const shout = "export const shout = (s) => s.toUpperCase() + '!';\n";
    await commitIn(
      world,
      a.tree.path,
      'src/words.mjs',
      `${shout}export const whisper = (s) => s.toLowerCase();\n`,
      'feat(words): whisper',
    );
    await commitIn(
      world,
      b.tree.path,
      'src/words.mjs',
      `${shout}export const sing = (s) => s + '~';\n`,
      'feat(words): sing',
    );
    await world.lanes.markReady(a.id);
    await world.lanes.markReady(b.id);
    const run = await integratorOf(world, impl).run();
    const outcomes = run.outcomes.map((outcome) => outcome.kind).join();
    must(outcomes === 'merged,merged', `the queue answered ${outcomes} for a trivial conflict`);
    const second = run.outcomes[1];
    must(
      second?.kind === 'merged' && second.resolved.includes('both_added'),
      'the conflict was not resolved as both-added',
    );
    must(main(world) === second.commit, 'main did not move to the resolved, tested commit');
    const words = show(world, 'src/words.mjs');
    must(
      words.includes('whisper') && words.includes('sing') && !words.includes('<<<<<<<'),
      `main's file is wrong:\n${words}`,
    );
    must(run.escalations.length === 0, 'a trivial conflict went to a person');
  });
}

/** 3. Two lanes changing one line: back to the lane's agent with its hunks; sent back again, a person is asked. */
export async function realConflict(impl: Implementations = REAL): Promise<void> {
  await withWorld(impl, async (world) => {
    const { a, b } = await twoLanes(world, { a: ['src/math.mjs'], b: ['src/math.mjs'] });
    await commitIn(
      world,
      a.tree.path,
      'src/math.mjs',
      'export const add = (a, b) => a + b + 0;\n',
      'refactor(math): zero',
    );
    await commitIn(world, b.tree.path, 'src/math.mjs', 'export const add = (a, b) => b + a;\n', 'refactor(math): swap');
    await world.lanes.markReady(a.id);
    const integrator = integratorOf(world, impl);
    must((await integrator.run()).outcomes[0]?.kind === 'merged', 'the first lane did not merge');
    const moved = main(world);
    world.coordination.drain('sb');
    await world.lanes.markReady(b.id);
    const first = await integrator.run();
    const outcome = first.outcomes[0];
    must(outcome?.kind === 'conflict', `a real conflict answered ${outcome?.kind ?? 'nothing'}`);
    must(main(world) === moved, 'main moved past a real conflict');
    const hunk = outcome.hunks[0];
    must(
      hunk?.file === 'src/math.mjs' &&
        hunk.main.join().includes('a + b + 0') &&
        hunk.lane.join().includes('b + a') &&
        hunk.base.join().includes('a + b;'),
      'the hunk does not carry all three sides',
    );
    const told = events(world, 'sb');
    must(
      told.includes('real conflicts') && told.includes('b + a') && told.includes('a + b + 0'),
      `the lane's agent did not get the hunks:\n${told}`,
    );
    must(first.escalations.length === 0, 'a person was asked before the lane’s agent');
    must((await world.lanes.get(b.id)).status === 'active', 'a conflicted lane did not go back to active');
    await world.lanes.markReady(b.id);
    const second = await integrator.run();
    must(second.escalations.length === 1, 'a lane sent back twice did not reach a person');
    must(
      world.coordination
        .logForPerson(PROJECT, 'ada')
        .some((entry) => entry.kind === 'question' && entry.from === 'integrator' && entry.text.includes('b + a')),
      'the person’s question is not in the coordination log with the hunks',
    );
  });
}

/** 4. When main moves every open lane is told (log + inbox), and each one that rebases cleanly is rebased. */
export async function mainMoved(impl: Implementations = REAL): Promise<void> {
  await withWorld(impl, async (world) => {
    const { a, b } = await twoLanes(world, { a: ['src/math.mjs'], b: ['src/words.mjs'] });
    const c = (
      await world.lanes.open({
        projectId: PROJECT,
        title: 'docs',
        branch: 'lane/docs',
        claims: [],
        mode: 'ask',
        workers: [{ kind: 'session', id: 'sc', name: 'docs-agent' }],
        openedBy: 'sc',
      })
    ).lane;
    world.coordination.register({
      sessionId: 'sc',
      name: 'docs-agent',
      projectId: PROJECT,
      laneId: c.id,
      machineId: 'hub',
      doingNow: null,
      personId: 'ada',
    });
    await commitIn(
      world,
      a.tree.path,
      'src/math.mjs',
      'export const add = (a, b) => a + b; // sum\n',
      'docs(math): note',
    );
    await commitIn(
      world,
      b.tree.path,
      'src/words.mjs',
      "export const shout = (s) => s.toUpperCase() + '!'; // loud\n",
      'docs(words): note',
    );
    await world.lanes.markReady(a.id);
    const run = await integratorOf(world, impl).run();
    const merged = run.outcomes[0];
    must(merged?.kind === 'merged', 'the lane did not merge');
    const sha = merged.commit.slice(0, 7);
    for (const [session, lane] of [
      ['sb', b],
      ['sc', c],
    ] as const) {
      const told = events(world, session);
      must(told.includes(`moved to ${sha}`), `lane "${lane.title}" was not told main moved to ${sha}`);
      must(
        world.coordination.logFor(session).some((entry) => entry.kind === 'main_moved' && entry.text.includes(sha)),
        `lane "${lane.title}" has no "main moved" in its log`,
      );
      must(told.includes('Rebased'), `lane "${lane.title}" was not rebased`);
      const head = git(world.root, 'rev-parse', lane.branch).trim();
      must(
        git(world.root, 'merge-base', 'main', lane.branch).trim() === merged.commit,
        `lane "${lane.title}" is not on top of main (head ${head})`,
      );
      must(
        (await world.lanes.get(lane.id)).baseCommit === merged.commit,
        `lane "${lane.title}"'s record kept its old base`,
      );
    }
    must(run.rebases.filter((result) => result.kind === 'rebased').length === 2, 'not every clean lane was rebased');
  });
}

export const INTEGRATOR_CHECKS = { integratorStarts, trivialConflict, realConflict, mainMoved } as const;
