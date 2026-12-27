/**
 * D.7 proof: this app updates ITSELF from a session, through the real local engine (SQLite, ./testing/local-self-child.ts,
 * launched as server/main.ts launches it), the REAL deploy runner over a pretend machine (./testing/fake-self-target.ts)
 * and a real git repo as the canonical one. The runner's restart stops the app with SIGTERM and starts the next build's
 * process over the same app folder, as Docker does.
 *
 *   computed      a plan the agent supplies is refused; the desk's card is the code's (builds, commits, migrations)
 *   refusals      a commit off main, an edited applied migration: refused before any card
 *   person only   a trust policy that runs request_deploy unasked (Auto, Bypass) still leaves the card pending; the
 *                 launch token alone (a session's own Bash) decides no card, and no batch answer reaches one
 *   card life     a card outlives the turn that asked (still pending after it ended); replacing the settings it was
 *                 filed under takes it off the page (cancelled), and the settings never wait on the person for it
 *   stranded      a version that cannot reach the runner while an update is open keeps its sessions held for a person
 *   clearance     an accepted card is refused until the self-update proof's result clears
 *   update        accepted: the sessions run on through the build; the restart drains them; the new process holds
 *                 them while the health gate runs (new turns refused), resumes them FIRST, then tells the resumed
 *                 turn; its model reads "[deploy] cc-A → cc-B: live" at its next step boundary
 *
 * Mutants, each caught by the check named: agentPlanTrusted (computed), policyDecides and pressUnbound (person only),
 * clearanceIgnored (clearance), strandedRuns (stranded), pauseAtSubmit, noRecover and reportBeforeResume (update).
 * The same update through a real turn of the app's own sessions: ./verify-local-self-turn.test.ts.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { buildIdOf } from './self-plan-rules.ts';
import { SELF_TARGET } from './testing/fake-self-target.ts';
import { launch, running, type Engine, type Line } from './testing/launch.ts';
import {
  answer,
  answerAsScript,
  boundary,
  cardFor,
  clear,
  deployCards,
  freshWorld,
  held,
  jobs,
  noticeWith,
  request,
  settle,
  sleep,
  type World,
} from './testing/self-world.ts';
import type { DeployWiringMutant } from './wiring.ts';

const CHILD = join(import.meta.dirname, 'testing', 'local-self-child.ts');

/** The plan is the code's: an agent's plan refused, refusals before any card, the card naming builds and migrations. */
async function computedPlan(engine: Engine, w: World): Promise<string[]> {
  const failures: string[] = [];
  const forged = await request(engine, 's-forged', w.git.c1, '-- nothing to see');
  if (forged['status'] !== 'refused' || !String(forged['reason']).startsWith('self_plan_is_computed'))
    failures.push(`an agent's plan was taken: ${JSON.stringify(forged)}`);
  engine.send({ op: 'end', sessionId: 's-forged' });
  return failures;
}

/** Person only: a policy that would run request_deploy unasked still leaves the card for the person. */
async function personOnly(engine: Engine, w: World): Promise<string[]> {
  const failures: string[] = [];
  const policy = await engine.call('POST', '/v1/approval-policies', {
    scope: 'user',
    subject: { kind: 'tool', id: 'request_deploy', name: null },
    level: 'autonomous',
  });
  if (policy.status !== 200 && policy.status !== 201) failures.push(`the policy answered ${String(policy.status)}`);
  await request(engine, 's-policy', w.git.c1);
  try {
    const card = await cardFor(engine, buildIdOf(w.git.c1), 's-policy');
    if (card.status !== 'pending') failures.push(`a policy answered the card: ${card.status}`);
    else await answer(engine, card, 'reject');
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  engine.send({ op: 'end', sessionId: 's-policy' });
  await sleep(300);
  const id = (policy.json as { id?: string } | null)?.id;
  if (id !== undefined) await engine.call('DELETE', `/v1/approval-policies/${id}`);
  return failures;
}

/**
 * Card life: the card outlives the turn that asked (the turn ends, the card is still pending: the person's accept
 * works then, ./verify-local-self-turn.test.ts presses it); replacing the deploy settings withdraws it (cancelled),
 * and the PUT does not wait on the person for it. Leaves the settings in place.
 */
async function cardLife(engine: Engine, w: World): Promise<string[]> {
  const failures: string[] = [];
  await request(engine, 's-left', w.git.c1);
  const card = await cardFor(engine, buildIdOf(w.git.c1), 's-left');
  engine.send({ op: 'end', sessionId: 's-left' });
  await sleep(1000);
  const after = (await deployCards(engine)).find((c) => c.id === card.id);
  if (after?.status !== 'pending') failures.push(`once its turn ended the card was ${after?.status ?? 'gone'}`);
  const replaced = await Promise.race([settle(engine, w).then(() => true), sleep(15_000).then(() => false)]);
  if (!replaced) failures.push('the settings waited on the card');
  await sleep(500);
  const withdrawn = (await deployCards(engine)).find((c) => c.id === card.id);
  if (withdrawn?.status !== 'cancelled')
    failures.push(`new settings left the old card ${withdrawn?.status ?? 'gone'}, not cancelled`);
  return failures;
}

/** Clearance: an accepted card is refused while no self-update proof clears; the runner never gets a job. */
async function clearanceRefuses(engine: Engine, w: World): Promise<string[]> {
  const failures: string[] = [];
  await request(engine, 's-clear', w.git.c1);
  const card = await cardFor(engine, buildIdOf(w.git.c1), 's-clear');
  await answer(engine, card, 'approve');
  try {
    await noticeWith(engine, 's-clear', /refused \(self_deploy_unverified\)/, 10_000);
  } catch {
    failures.push('no self_deploy_unverified refusal');
  }
  await sleep(500);
  if ((await jobs(w)).length > 0) failures.push('the runner got a job without the clearance');
  engine.send({ op: 'end', sessionId: 's-clear' });
  return failures;
}

/**
 * Person-only presses: the launch token alone (what a session's own Bash holds) decides no deploy card, either way,
 * and no batch answer reaches one; the card stays pending and the runner gets nothing. The person's press then works.
 */
async function pressRequired(engine: Engine, w: World): Promise<string[]> {
  const failures: string[] = [];
  await request(engine, 's-script', w.git.c1);
  const card = await cardFor(engine, buildIdOf(w.git.c1), 's-script');
  const scripted = await answerAsScript(engine, card, 'approve');
  if (scripted.status !== 403) failures.push(`a script's press answered ${String(scripted.status)}`);
  const batch = await engine.call(
    'POST',
    '/v1/approvals/decisions',
    { items: [{ id: card.id, argsHash: card.argsHash }], effect: 'reject' },
    { press: true },
  );
  const batched = (batch.json as { results?: { approval: unknown }[] } | null)?.results?.[0];
  if (batched?.approval !== null) failures.push(`a batch answered the deploy card: ${JSON.stringify(batch.json)}`);
  await sleep(500);
  const now = await cardFor(engine, buildIdOf(w.git.c1), 's-script');
  if (now.status !== 'pending') failures.push(`a script's press decided the card: ${now.status}`);
  if ((await jobs(w)).length > 0) failures.push('the runner got a job from a script’s press');
  const pressed = await answer(engine, now, 'reject');
  if (pressed.status !== 200) failures.push(`the person's press answered ${String(pressed.status)}`);
  engine.send({ op: 'end', sessionId: 's-script' });
  return failures;
}

/**
 * The process an update put in place cannot reach the runner (its secret file unreadable) while the record says an
 * update is open: its sessions stay held, the status says a person is needed, a script cannot release them and the
 * person can. Answers its failures.
 */
async function strandedStaysHeld(w: World, mutant: DeployWiringMutant | null): Promise<string[]> {
  const failures: string[] = [];
  writeFileSync(
    join(w.dir, 'deploys.json'),
    JSON.stringify({
      runner: { url: w.target.apiUrl, clientId: 'app', secretFile: join(w.dir, 'no-such-secret') },
      targets: [],
      self: {
        targetId: SELF_TARGET,
        name: 'This Cuck Code',
        repo: w.git.repo,
        branch: 'main',
        clearanceFile: w.clearanceFile,
        requireCode: false,
        buildHost: null,
        buildCaps: null,
      },
    }),
    { mode: 0o600 },
  );
  writeFileSync(
    join(w.dir, 'self-deploy.json'),
    JSON.stringify({
      phase: 'submitted',
      coupling: 'self',
      targetId: SELF_TARGET,
      version: buildIdOf(w.git.c1),
      approvalId: 'deploy-open',
      sessionId: 's-open',
      jobId: 'job-open',
      holds: true,
      startedAt: new Date().toISOString(),
      outcome: null,
      reason: null,
    }),
  );
  const engine = await launch(
    join(import.meta.dirname, 'testing', 'local-self-child.ts'),
    w.env(buildIdOf(w.git.c1)),
    mutant === null ? [] : [`--mutant=${mutant}`],
  );
  try {
    await sleep(500);
    if (!(await held(engine))) failures.push('the sessions ran with an open update this version cannot follow');
    const status = (await engine.call('GET', '/v1/deploys/status')).json as { open?: { needsPerson?: boolean } };
    if (status.open?.needsPerson !== true)
      failures.push(`the status does not ask for a person: ${JSON.stringify(status)}`);
    if ((await engine.call('POST', '/v1/deploys/release')).status !== 403)
      failures.push('a script released the held sessions');
    const released = await engine.call('POST', '/v1/deploys/release', undefined, { press: true });
    if (mutant === null && released.status !== 200)
      failures.push(`the person could not release: ${String(released.status)}`);
    if (await held(engine)) failures.push('the sessions stayed held after the person released them');
  } finally {
    await engine.stop();
  }
  return failures;
}

/** The whole update, with the app restarted by the runner. Answers its failures and the process left running. */
async function update(w: World, mutant: DeployWiringMutant | null): Promise<{ failures: string[]; last: Engine }> {
  const failures: string[] = [];
  const extra = mutant === null ? [] : [`--mutant=${mutant}`];
  const a = await launch(CHILD, w.env(buildIdOf(w.git.c0)), extra);
  await settle(a, w);
  clear(w);
  const restarted = new Promise<Engine>((resolve, reject) => {
    w.target.onRestart(async () => {
      try {
        await a.stop(); // Docker's SIGTERM: the engine drains
        resolve(await launch(CHILD, w.env(buildIdOf(w.git.c1)), [...extra, '--resume=s-self']));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
  const build = w.target.build();
  const asked = await request(a, 's-self', w.git.c1);
  if (asked['status'] !== 'awaiting_approval') failures.push(`asking answered ${JSON.stringify(asked)}`);
  const card = await cardFor(a, buildIdOf(w.git.c1), 's-self');
  const data = card.preview.data as Record<string, unknown>;
  if (card.preview.kind !== 'self_deploy' || data['from'] !== buildIdOf(w.git.c0) || data['to'] !== buildIdOf(w.git.c1))
    failures.push(`the card is not the code's: ${JSON.stringify(card.preview)}`);
  if (
    JSON.stringify(data['migrations']) !==
    JSON.stringify([{ name: 'notes/0001_notes.sql', reversible: true, reasons: [] }])
  )
    failures.push(`the card's migrations: ${JSON.stringify(data['migrations'])}`);
  await answer(a, card, 'approve');
  await noticeWith(a, 's-self', /is on the deploy runner/);
  await build.started;
  // The build runs on the host: the sessions go on.
  if (await held(a)) failures.push('the sessions were held through the build');
  build.release();
  const next = await restarted;
  // The new process holds its sessions while the health gate runs; new turns are refused.
  await sleep(300);
  if (!(await held(next))) failures.push('the new process ran its sessions before the health gate passed');
  w.target.gate.open();
  try {
    const live = await noticeWith(next, 's-self', /^\[deploy\] cc-[0-9a-f]{12} → cc-[0-9a-f]{12}: live\./, 60_000);
    if ((live['notice'] as Line)['live'] !== true) failures.push('the outcome was told before the turn resumed');
    const read = await boundary(next, 's-self');
    if (!read.some((text) => text.includes(`${buildIdOf(w.git.c0)} → ${buildIdOf(w.git.c1)}: live`)))
      failures.push(`the resumed turn's model did not read the outcome: ${JSON.stringify(read)}`);
  } catch (error) {
    failures.push(`no live notice: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (await held(next)) failures.push('the sessions stayed held after the update went live');
  if (w.target.serving() !== buildIdOf(w.git.c1)) failures.push(`the site serves ${String(w.target.serving())}`);
  return { failures, last: next };
}

describe('D.7: this app updates itself from a session (real local engine, real runner, real git)', () => {
  const cleanup: (() => Promise<void>)[] = [];
  afterEach(() => {
    for (const child of running) child.kill('SIGKILL');
    running.clear();
  });
  afterAll(async () => {
    for (const step of cleanup.reverse()) await step();
  }, 60_000);

  const fresh = (): Promise<World> => freshWorld(cleanup);

  it('computes the card from the code, keeps it for the person, refuses until cleared, and updates itself', async () => {
    const w = await fresh();
    const engine = await launch(CHILD, w.env(buildIdOf(w.git.c0)));
    await settle(engine, w, true);
    expect(await computedPlan(engine, w)).toEqual([]);
    expect(await request(engine, 's-off', w.git.side)).toMatchObject({ status: 'refused' });
    expect(String((await request(engine, 's-off', w.git.side))['reason'])).toMatch(/^self_not_on_main/);
    expect(String((await request(engine, 's-edit', w.git.c2))['reason'])).toMatch(/^self_migration_edited/);
    expect(String((await request(engine, 's-same', w.git.c0))['reason'])).toMatch(/^self_same_build/);
    engine.send({ op: 'end', sessionId: 's-off' });
    // The code field, when the runner asks for one; the commit subject is data.
    await request(engine, 's-code', w.git.c1);
    const coded = await cardFor(engine, buildIdOf(w.git.c1), 's-code');
    expect(coded.fields?.properties['code']?.type).toBe('string');
    expect(coded.preview.data).toMatchObject({
      codeRequired: true,
      commitCount: 1,
      commits: [{ subject: 'adds notes <b>bold</b>' }],
      reversible: true,
      snapshot: null,
    });
    // The person types the code on the card: it reaches the desk in memory only, never the stored approval (which a
    // session's own Bash can read with the launch token).
    const typed = await engine.call(
      'POST',
      `/v1/approvals/${coded.id}/decision`,
      { actionId: 'approve', argsHash: coded.argsHash, editedArgs: { ...(coded.args as object), code: '424242' } },
      { press: true },
    );
    expect(typed.status, JSON.stringify(typed.json)).toBe(200);
    await noticeWith(engine, 's-code', /refused \(self_deploy_unverified\)/, 10_000);
    const stored = await engine.call('GET', `/v1/approvals/${coded.id}`);
    expect(JSON.stringify(stored.json)).not.toContain('424242');
    expect(JSON.stringify((await engine.call('GET', '/v1/approvals?limit=50')).json)).not.toContain('424242');
    engine.send({ op: 'end', sessionId: 's-code' });
    expect(await cardLife(engine, w)).toEqual([]);
    expect(await personOnly(engine, w)).toEqual([]);
    expect(await pressRequired(engine, w)).toEqual([]);
    expect(await clearanceRefuses(engine, w)).toEqual([]);
    await engine.stop();

    const done = await update(w, null);
    expect(done.failures).toEqual([]);
    const ran = await jobs(w);
    expect(ran.map((j) => j.status)).toEqual(['deployed']);
    expect(ran[0]?.request.plan.schemaSql).toContain('-- notes/0001_notes\n');
    await done.last.stop();
  }, 300_000);

  it('(mutant) a desk that takes the agent’s plan is caught', async () => {
    const w = await fresh();
    const engine = await launch(CHILD, w.env(buildIdOf(w.git.c0)), ['--mutant=agentPlanTrusted']);
    await settle(engine, w);
    expect((await computedPlan(engine, w)).some((f) => f.startsWith("an agent's plan was taken"))).toBe(true);
    await engine.stop();
  }, 120_000);

  it('(mutant) a trust policy that answers a deploy card is caught', async () => {
    const w = await fresh();
    const engine = await launch(CHILD, w.env(buildIdOf(w.git.c0)), ['--policy-decides']);
    await settle(engine, w);
    const failures = await personOnly(engine, w);
    expect(failures.some((f) => /a policy answered the card|no deploy card/.test(f))).toBe(true);
    await engine.stop();
  }, 120_000);

  it('(mutant) a self deploy without the clearance is caught', async () => {
    const w = await fresh();
    const engine = await launch(CHILD, w.env(buildIdOf(w.git.c0)), ['--mutant=clearanceIgnored']);
    await settle(engine, w);
    expect(await clearanceRefuses(engine, w)).toContain('the runner got a job without the clearance');
    await engine.stop();
  }, 120_000);

  it('an update this version cannot follow holds its sessions for a person', async () => {
    expect(await strandedStaysHeld(await fresh(), null)).toEqual([]);
  }, 120_000);

  it('(mutant) a script’s press that decides a deploy card is caught', async () => {
    const w = await fresh();
    const engine = await launch(CHILD, w.env(buildIdOf(w.git.c0)), ['--press-unbound']);
    await settle(engine, w);
    const failures = await pressRequired(engine, w);
    expect(failures.some((f) => f.startsWith("a script's press"))).toBe(true);
    await engine.stop();
  }, 120_000);

  it('(mutant) running the sessions when this version cannot reach the runner is caught', async () => {
    expect(await strandedStaysHeld(await fresh(), 'strandedRuns')).toContain(
      'the sessions ran with an open update this version cannot follow',
    );
  }, 120_000);

  for (const [mutant, caught] of [
    ['pauseAtSubmit', 'the sessions were held through the build'],
    ['noRecover', 'the new process ran its sessions before the health gate passed'],
    ['reportBeforeResume', 'the outcome was told before the turn resumed'],
  ] as const)
    it(`(mutant) ${mutant} is caught`, async () => {
      const w = await fresh();
      const done = await update(w, mutant).catch((error: unknown) => ({
        failures: [`the update broke: ${error instanceof Error ? error.message : String(error)}`],
        last: null,
      }));
      expect(done.failures).toContain(caught);
      await done.last?.stop();
    }, 240_000);
});
