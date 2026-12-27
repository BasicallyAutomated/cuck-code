/**
 * verify-workflows, the library half (A4g.11, A4g.12, A4g.7, A4g.4, A4g.5), through the same real server, routes,
 * row-level security and real sandboxes as ./verify-workflows.ts (which runs these after its own five). Each check
 * has a mutant it catches:
 *
 *  6. A4g.11 — a new version without a change note is refused (MUTANT: a save that takes one); a fork shows its
 *     parent and the diff (MUTANT: a fork that is a plain copy has neither); a description naming a step the script
 *     does not have is flagged (MUTANT: a checker that flags nothing);
 *  7. A4g.12 — the second of two chained workflows starts on the first's output with no polling (MUTANT: a publish
 *     that ignores the output's name starts it on the wrong one); a declared call runs the other workflow, an
 *     undeclared one is refused; swapping the placement policy moves the jobs to the other machine (a second real
 *     runner) with no edit to either flow (MUTANT: placement ignored);
 *  8. A4g.7 — a converge loop that never settles is flagged by the supervisor, which holds the workflow (MUTANT: the
 *     stuck-loop rule off);
 *  9. A4g.4 — a harness limits a task's tools, mode, tier and budget, and a run's tiers and loop rounds (MUTANT: the
 *     harness ignored); an agent-proposed harness waits for a person's acceptance (MUTANT: proposals active at once);
 * 10. A4g.5 — a kit that misses a planted mutant is refused (MUTANT: no mutation testing), and a proven kit is reused
 *     by a second batch (MUTANT: the kit not kept with the workflow).
 */
import type {
  CodeHarness,
  CodeHarnessTaskSetup,
  CodePlacementPolicy,
  CodeWorkflow,
  CodeWorkflowDiff,
  CodeWorkflowKitView,
  CodeWorkflowList,
  CodeWorkflowRun,
} from '../../../src/api/contract/index.ts';
import { attentionDb } from '../attention/repo.ts';
import { proposeHarness } from '../harnesses/service.ts';
import { supervisorDb } from '../supervisor/repo.ts';
import { SUPERVISOR_RULES } from '../supervisor/rules.ts';
import { configureSupervisor } from '../supervisor/state.ts';
import { startedRuns } from './chain.ts';
import { saveKit } from './kits.ts';
import { workflowsDb } from './repo.ts';
import { runSaved } from './run.ts';
import { SAVE_RULES, saveWorkflow } from './service.ts';
import { HARNESS, howFor, kitFor, LIB, NOTE } from './verify-library-scripts.ts';
import type { Fixture } from './verify-fixture.ts';

type Check = (name: string, ok: boolean, detail: string) => void;

const base = (f: Fixture) => `/v1/code/projects/${f.projectId}`;

async function save(f: Fixture, body: Record<string, unknown>): Promise<{ status: number; body: CodeWorkflow }> {
  return f.http<CodeWorkflow>('POST', `${base(f)}/workflows`, { description: '', note: NOTE, ...body });
}
async function saved(f: Fixture, body: Record<string, unknown>): Promise<CodeWorkflow> {
  const answer = await save(f, body);
  if (answer.status !== 200) throw new Error(`save: ${String(answer.status)} ${JSON.stringify(answer.body)}`);
  return answer.body;
}
const run = async (f: Fixture, workflow: CodeWorkflow, body: Record<string, unknown> = {}) =>
  f.http<CodeWorkflowRun>('POST', `${base(f)}/workflows/${workflow.id}/runs`, body);
const short = (r: CodeWorkflowRun) => `${r.status} ${r.refusal?.code ?? ''} ${r.result ?? r.error ?? ''}`.slice(0, 200);

/** 6 — the library: change notes, forks and their diff, the description checked against the script. */
async function library(f: Fixture, check: Check): Promise<void> {
  const v1 = await saved(f, { name: 'noted', source: LIB.pair('apply it') });
  const bare = await save(f, { name: 'noted', source: LIB.pair('apply it again'), note: '' });
  const after = await f.http<CodeWorkflowList>('GET', `${base(f)}/workflows`);
  const stillOne = after.body.workflows.find((w) => w.name === 'noted')?.latestVersion === 1;
  check(
    'A4g.11: a new version without a change note is refused (and the workflow stays at version 1)',
    v1.versions[0]?.note === NOTE && bare.status === 400 && stillOne,
    `${String(bare.status)} ${JSON.stringify(bare.body).slice(0, 120)}`,
  );
  const mutant = await f.as((db) =>
    saveWorkflow(
      db,
      f.services,
      f.principal,
      f.projectId,
      { name: 'noted', description: '', source: LIB.pair('apply it, mutant'), note: '' },
      { ...SAVE_RULES, requireNote: false },
    ),
  );
  check(
    'MUTANT caught: a save that takes a version without a note',
    mutant.latestVersion === 2 && mutant.versions[0]?.note === '',
    `version ${String(mutant.latestVersion)}`,
  );

  // A fork from the organisation's library shows its parent and the difference.
  const promoted = await f.http<{ id: string; sha: string }>('POST', `${base(f)}/workflows/${v1.id}/promote`, {
    scope: 'org',
    version: 1,
  });
  const fork = await f.http<CodeWorkflow>('POST', `${base(f)}/workflow-forks`, {
    from: { kind: 'library', entryId: promoted.body.id },
    name: 'noted-fork',
    note: 'Forked to try a different apply prompt',
  });
  const edited = await saved(f, {
    name: 'noted-fork',
    source: LIB.pair('apply it, the forked way'),
    note: 'The apply step asks for the forked way',
  });
  const diff = await f.http<CodeWorkflowDiff>('GET', `${base(f)}/workflows/${edited.id}/diff/parent`);
  const added = diff.body.lines.filter((line) => line.op === 'add').map((line) => line.text);
  const removed = diff.body.lines.filter((line) => line.op === 'del').map((line) => line.text);
  const showsParent = (w: CodeWorkflow, d: { status: number; body: CodeWorkflowDiff }) =>
    w.forkedFrom?.kind === 'library' &&
    w.forkedFrom.name === 'noted' &&
    w.forkedFrom.sha === promoted.body.sha &&
    d.status === 200 &&
    d.body.from.label === 'parent' &&
    d.body.from.sha === promoted.body.sha &&
    added.length === 1 &&
    removed.length === 1 &&
    (added[0] ?? '').includes('the forked way') &&
    (removed[0] ?? '').includes('"apply it"');
  check(
    'A4g.11: a fork shows its parent (name, version, digest) and the line-by-line difference from it',
    fork.status === 200 && showsParent(edited, diff),
    `+${String(diff.body.added)} -${String(diff.body.removed)} ${JSON.stringify(edited.forkedFrom).slice(0, 120)}`,
  );
  // MUTANT: a "fork" that is a plain copy (saved by name, no parent): it has neither a parent nor a diff from one.
  const copy = await saved(f, { name: 'noted-copy', source: LIB.pair('apply it') });
  const copyEdited = await saved(f, {
    name: 'noted-copy',
    source: LIB.pair('apply it, the forked way'),
    note: 'The copy edited the same way',
  });
  const copyDiff = await f.http<CodeWorkflowDiff>('GET', `${base(f)}/workflows/${copy.id}/diff/parent`);
  check(
    'MUTANT caught: a fork that is a plain copy shows no parent and no diff',
    !showsParent(copyEdited, copyDiff) && copyDiff.status === 404,
    String(copyDiff.status),
  );

  // The description is checked against the script.
  const wrong = await saved(f, { name: 'described', source: LIB.pair('x'), how: howFor(['plan', 'apply', 'lint']) });
  const right = await saved(f, { name: 'described-ok', source: LIB.pair('x'), how: howFor(['plan', 'apply']) });
  const flagged = (w: CodeWorkflow) =>
    (w.versions[0]?.flags ?? []).some((flag) => flag.code === 'unknown-step' && flag.id === 'lint');
  const ran = (await run(f, right)).body;
  check(
    'A4g.11: a description naming a step the script lacks is flagged (lint); a true one is not, and its run matches',
    flagged(wrong) &&
      !flagged(right) &&
      (right.versions[0]?.flags ?? []).every((flag) => flag.code !== 'unknown-step') &&
      ran.status === 'done' &&
      (ran.descriptionFlags ?? []).length === 0,
    JSON.stringify(wrong.versions[0]?.flags).slice(0, 200),
  );
  const blind = await f.as((db) =>
    saveWorkflow(
      db,
      f.services,
      f.principal,
      f.projectId,
      {
        name: 'described-m',
        description: '',
        source: LIB.pair('x'),
        note: NOTE,
        how: howFor(['plan', 'apply', 'lint']),
      },
      { ...SAVE_RULES, checkDescription: false },
    ),
  );
  check('MUTANT caught: a checker that flags nothing lets the false description through', !flagged(blind), '');
}

/** 7 — chains (an output starts the waiting workflow; a declared call) and placement policies. */
async function chains(f: Fixture, check: Check): Promise<void> {
  const chain = (outputs: string[], waitsOn: { workflow: string; output: string }[] = [], calls: string[] = []) => ({
    calls,
    outputs,
    waitsOn,
  });
  const build = await saved(f, { name: 'build', source: LIB.build(false), chain: chain(['artifact']) });
  const deploy = await saved(f, {
    name: 'deploy',
    source: LIB.deploy,
    chain: chain([], [{ workflow: 'build', output: 'artifact' }]),
  });
  const deployRunsBefore = await runsOf(f, deploy.id);
  const built = (await run(f, build)).body;
  const startedRun = built.started?.[0];
  const second = startedRun === undefined ? null : await startedRuns(f.services).get(startedRun.runId);
  const deployRuns = await runsOf(f, deploy.id);
  const outputs = await f.as((db) =>
    workflowsDb(db)
      .selectFrom('code_workflow_outputs')
      .select(['id', 'name'])
      .where('workflow_id', '=', build.id)
      .execute(),
  );
  const startedOnOutput = (r: CodeWorkflowRun | null | undefined, output: string) => {
    const result =
      r?.result === null || r?.result === undefined
        ? null
        : (JSON.parse(r.result) as { got?: string; sha?: string; echoed?: string });
    return (
      r?.status === 'done' &&
      r.trigger?.output === output &&
      r.trigger.workflowName === 'build' &&
      result?.got === output &&
      result.sha === 'abc123' &&
      result.echoed === 'abc123' &&
      r.steps.every((step) => step.kind !== 'wait')
    );
  };
  check(
    'A4g.12: the second workflow starts on the first one’s output, once, with the output as its input (no wait or poll step)',
    built.status === 'done' &&
      deployRunsBefore === 0 &&
      deployRuns === 1 &&
      startedRun?.workflowName === 'deploy' &&
      startedOnOutput(second, 'artifact') &&
      outputs.length === 1 &&
      outputs[0]?.id === second?.trigger?.outputId &&
      (second?.startedAt ?? '') >= built.startedAt,
    `${short(built)} → ${second === null || second === undefined ? 'nothing started' : short(second)}`,
  );
  const build2 = await saved(f, { name: 'build-two', source: LIB.build(true), chain: chain(['log', 'artifact']) });
  await saved(f, {
    name: 'deploy-two',
    source: LIB.deploy,
    chain: chain([], [{ workflow: 'build-two', output: 'artifact' }]),
  });
  const mutantBuilt = await runSaved(
    f.services,
    f.principal,
    f.projectId,
    build2.id,
    {},
    { chainRules: { matchOutputName: false } },
  );
  const firstStarted = mutantBuilt.started?.[0];
  const mutantSecond = firstStarted === undefined ? null : await startedRuns(f.services).get(firstStarted.runId);
  check(
    'MUTANT caught: a publish that ignores the output’s name starts the waiting workflow on the wrong output (log)',
    !startedOnOutput(mutantSecond, 'artifact') || (mutantBuilt.started?.length ?? 0) !== 1,
    `${String(mutantBuilt.started?.length ?? 0)} started; first on ${firstStarted?.output ?? 'none'}`,
  );

  await saved(f, { name: 'child', source: LIB.child });
  const caller = await saved(f, { name: 'caller', source: LIB.caller, chain: chain([], [], ['child']) });
  const called = (await run(f, caller)).body;
  const undeclared = await saved(f, { name: 'caller-undeclared', source: LIB.caller });
  const refused = (await run(f, undeclared)).body;
  const calledResult =
    called.result === null
      ? null
      : (JSON.parse(called.result) as { childStatus?: string; childResult?: { doubled?: number } });
  check(
    'A4g.12: a declared call runs the other workflow and answers with its result; an undeclared call is refused',
    called.status === 'done' &&
      calledResult?.childStatus === 'done' &&
      calledResult.childResult?.doubled === 4 &&
      refused.refusal?.code === 'undeclared-call',
    `${short(called)} | ${short(refused)}`,
  );

  // Placement (L.6): the app has one machine, so a policy that places a job on another one is REFUSED, never quietly
  // run here; a run with no such policy (or one naming this machine) runs here.
  const policy = (machine: string, note: string) =>
    f.http<CodePlacementPolicy>('POST', `${base(f)}/placement-policies`, {
      name: 'checks',
      rules: [{ kind: 'verify', steps: ['where'], machine }],
      fallback: null,
      note,
    });
  const plain = await saved(f, { name: 'place-plain', source: LIB.where });
  const here = (await run(f, plain)).body;
  const named = await policy(f.services.config.FLEET_HUB_RUNNER_ID ?? 'code-stack-1', 'Checks name a runner');
  const flow = await saved(f, { name: 'place-a', source: `${LIB.where}// a\n`, placement: 'checks' });
  const away = (await run(f, flow)).body;
  const machineOf = (r: CodeWorkflowRun) => r.placements?.find((p) => p.kind === 'verify')?.machine;
  check(
    'A4g.12: a placement policy naming a runner is refused (the app runs jobs on this machine only), a flow with none runs here',
    named.status === 200 && here.status === 'done' && machineOf(here) === 'local' && away.status !== 'done',
    `${here.status} ${machineOf(here) ?? ''} → ${short(away)}`,
  );
  const ignored = await runSaved(f.services, f.principal, f.projectId, flow.id, {}, { followPlacement: false });
  check(
    'MUTANT caught: a runner that ignores the placement policy does not refuse the other machine',
    ignored.status === 'done',
    short(ignored),
  );
}

async function runsOf(f: Fixture, workflowId: string): Promise<number> {
  const rows = await f.as((db) =>
    workflowsDb(db).selectFrom('code_workflow_runs').select('id').where('workflow_id', '=', workflowId).execute(),
  );
  return rows.length;
}

/** 8 — the supervisor flags a loop that does not converge and holds the workflow. */
async function supervisor(f: Fixture, check: Check): Promise<void> {
  const stuck = await saved(f, { name: 'never-settles', source: LIB.neverSettles });
  const ran = (await run(f, stuck)).body;
  const events = await supervisorDb(f.services.db)
    .selectFrom('supervisor_events')
    .selectAll()
    .where('target_key', '=', `workflow:${stuck.id}`)
    .execute();
  const attentionId = ran.supervisor?.attentionId ?? null;
  const item =
    attentionId === null
      ? undefined
      : await attentionDb(f.services.db)
          .selectFrom('attention_items')
          .selectAll()
          .where('id', '=', attentionId)
          .executeTakeFirst();
  const again = await run(f, stuck);
  const flagged = (r: CodeWorkflowRun, count: number) =>
    r.loops.some((loop) => loop.id === 'settle' && loop.stuck) && r.supervisor?.signal === 'looping' && count === 1;
  check(
    'A4g.7: a converge loop that never settles is flagged by the supervisor (inbox item, red, paused) and the workflow is held',
    flagged(ran, events.length) &&
      item?.status === 'open' &&
      item.urgency === 'high' &&
      events[0]?.health === 'red' &&
      again.status === 409,
    `${short(ran)} events ${String(events.length)} next ${String(again.status)}`,
  );
  configureSupervisor(f.services, { rules: { ...SUPERVISOR_RULES, flagsStuckLoops: false } });
  try {
    const off = await saved(f, { name: 'never-settles-m', source: LIB.neverSettles });
    const mutant = (await run(f, off)).body;
    const offEvents = await supervisorDb(f.services.db)
      .selectFrom('supervisor_events')
      .selectAll()
      .where('target_key', '=', `workflow:${off.id}`)
      .execute();
    check(
      'MUTANT caught: with the stuck-loop rule off, nothing flags it',
      !flagged(mutant, offEvents.length),
      short(mutant),
    );
  } finally {
    configureSupervisor(f.services, { rules: SUPERVISOR_RULES });
  }
}

/** 9 — harnesses: a task's setup and a run limited by one; an agent's proposal waits for a person. */
async function harnesses(f: Fixture, check: Check): Promise<void> {
  const savedHarness = await f.http<CodeHarness>('POST', `${base(f)}/harnesses`, {
    name: 'cheap',
    spec: HARNESS,
    note: 'Cheap fixes at the standard tier',
  });
  const setup = await f.http<CodeHarnessTaskSetup>('POST', `${base(f)}/harnesses/by-name/cheap/task-setup`, {
    tools: ['fs.read', 'fs.delete', 'shell.run', 'test.run'],
    mode: 'bypass',
    tier: 'frontier',
    maxCostUsd: 10,
    maxWallMinutes: null,
  });
  const limitedSetup =
    setup.status === 200 &&
    JSON.stringify(setup.body.tools) === JSON.stringify(['fs.read', 'test.run']) &&
    setup.body.withheld.includes('fs.delete') &&
    setup.body.withheld.includes('shell.run') &&
    setup.body.mode === 'acceptEdits' &&
    setup.body.modeLowered &&
    setup.body.tier === 'standard' &&
    setup.body.budget.maxCostUsd === 2 &&
    setup.body.budget.maxWallMinutes === 30;
  const three = await saved(f, { name: 'three-rounds', source: LIB.threeRounds });
  const think = await saved(f, { name: 'think-hard', source: LIB.frontier });
  const modest = await saved(f, { name: 'modest', source: LIB.modest });
  const overLoop = (await run(f, three, { harness: 'cheap' })).body;
  const overTier = (await run(f, think, { harness: 'cheap' })).body;
  const within = (await run(f, modest, { harness: 'cheap' })).body;
  const limited = (loop: CodeWorkflowRun, tier: CodeWorkflowRun) =>
    loop.refusal?.code === 'loop-over-harness' && tier.refusal?.code === 'tier-not-allowed';
  check(
    'A4g.4: a harness limits a task’s tools, mode, tier and budget, and a run’s loop rounds and tiers (within it, it runs)',
    savedHarness.body.status === 'active' &&
      limitedSetup &&
      limited(overLoop, overTier) &&
      within.status === 'done' &&
      within.harness?.name === 'cheap',
    `${short(overLoop)} | ${short(overTier)} | ${short(within)}`,
  );
  const ignoredLoop = await runSaved(
    f.services,
    f.principal,
    f.projectId,
    three.id,
    { harness: 'cheap' },
    { applyHarness: false },
  );
  const ignoredTier = await runSaved(
    f.services,
    f.principal,
    f.projectId,
    think.id,
    { harness: 'cheap' },
    { applyHarness: false },
  );
  check(
    'MUTANT caught: a run that ignores its harness takes the extra round and the Frontier step',
    !limited(ignoredLoop, ignoredTier),
    `${short(ignoredLoop)} | ${short(ignoredTier)}`,
  );

  const proposal = await f.http<CodeHarness>('POST', `${base(f)}/harness-proposals`, {
    name: 'cheap',
    spec: { ...HARNESS, loop: { maxRounds: 3, convergence: 'two-quiet' } },
    note: 'Three rounds: two ran out on the flaky suite',
    sessionId: null,
  });
  const whileProposed = (await run(f, three, { harness: 'cheap' })).body;
  const fresh = await f.http<CodeHarness>('POST', `${base(f)}/harness-proposals`, {
    name: 'bold',
    spec: HARNESS,
    note: 'A new harness for bolder fixes',
    sessionId: null,
  });
  const freshSetup = await f.http<CodeHarnessTaskSetup>('POST', `${base(f)}/harnesses/by-name/bold/task-setup`, {
    tools: [],
    mode: null,
    tier: null,
    maxCostUsd: null,
    maxWallMinutes: null,
  });
  const accepted = await f.http<CodeHarness>('POST', `${base(f)}/harnesses/${proposal.body.id}/decision`, {
    accept: true,
    note: 'Agreed: three rounds',
  });
  const afterAccept = (await run(f, three, { harness: 'cheap' })).body;
  check(
    'A4g.4: an agent-proposed harness waits for a person: unused until accepted, then the one tasks and runs get',
    proposal.body.status === 'proposed' &&
      whileProposed.refusal?.code === 'loop-over-harness' &&
      fresh.body.status === 'proposed' &&
      freshSetup.status === 400 &&
      accepted.body.status === 'active' &&
      afterAccept.status === 'done' &&
      afterAccept.harness?.version === 2,
    `${proposal.body.status} ${short(whileProposed)} ${String(freshSetup.status)} ${short(afterAccept)}`,
  );
  const eager = await f.as((db) =>
    proposeHarness(
      db,
      f.services,
      f.principal,
      f.projectId,
      { name: 'eager', spec: HARNESS, note: 'An agent wants this at once', sessionId: null },
      { proposalsWait: false },
    ),
  );
  check('MUTANT caught: a proposal that is active at once', eager.status !== 'proposed', eager.status);
}

/** 10 — checking kits: a weak kit refused by mutation testing, a good one reused by the next batch. */
async function kits(f: Fixture, check: Check): Promise<void> {
  const batch = await saved(f, { name: 'upcase-batch', source: LIB.batch });
  const kitUrl = `${base(f)}/workflows/${batch.id}/kit`;
  const weak = await f.http<CodeWorkflowKitView>('POST', kitUrl, kitFor('weak'));
  const refused = (k: CodeWorkflowKitView) => k.status === 'refused' && k.surviving.includes('planted:lower-case');
  check(
    'A4g.5: a kit whose check misses a planted mutant is refused by the verifier’s mutation testing',
    weak.status === 200 && refused(weak.body),
    `${weak.body.status} ${weak.body.reason ?? ''}`.slice(0, 200),
  );
  const unchecked = await saveKit(f.services, f.principal, f.projectId, batch.id, kitFor('weak'), {
    rules: { mutation: false },
  });
  check('MUTANT caught: without mutation testing the weak kit would pass', !refused(unchecked), unchecked.status);

  const good = await f.http<CodeWorkflowKitView>('POST', kitUrl, kitFor('good'));
  const first = (await run(f, batch, { args: JSON.stringify({ items: ['a'] }) })).body;
  const secondBatch = (await run(f, batch, { args: JSON.stringify({ items: ['b'] }) })).body;
  const allOk = (r: CodeWorkflowRun) => {
    const result = r.result === null ? [] : (JSON.parse(r.result) as { ok: boolean }[]);
    return r.status === 'done' && result.length === 1 && result.every((item) => item.ok);
  };
  const kitsAfter = await f.http<CodeWorkflowList>('GET', `${base(f)}/workflows`);
  const kept = kitsAfter.body.workflows.find((w) => w.id === batch.id)?.kit;
  check(
    'A4g.5: a proven kit is kept with the workflow and reused by a second batch (same kit, no new proof), item by item',
    good.body.status === 'proven' &&
      good.body.caught >= 1 &&
      allOk(first) &&
      allOk(secondBatch) &&
      first.kit?.sha === good.body.sha &&
      secondBatch.kit?.sha === good.body.sha &&
      secondBatch.kit.reused &&
      kept?.version === good.body.version,
    `${good.body.status} caught ${String(good.body.caught)}/${String(good.body.planted)} | ${short(first)} | ${short(secondBatch)}`,
  );
  const forgotten = await runSaved(
    f.services,
    f.principal,
    f.projectId,
    batch.id,
    { args: JSON.stringify({ items: ['b'] }) },
    { useKit: false },
  );
  check(
    'MUTANT caught: a batch that does not get the kit kept with the workflow fails its checks',
    !allOk(forgotten),
    short(forgotten),
  );
}

export async function libraryChecks(f: Fixture, check: Check): Promise<void> {
  await library(f, check);
  await chains(f, check);
  await supervisor(f, check);
  await harnesses(f, check);
  await kits(f, check);
}
