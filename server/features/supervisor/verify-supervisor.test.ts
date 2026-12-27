/**
 * verify-supervisor (A2b.8), against the real server and database. One fixture per run (./verify-supervisor.test-
 * support.ts): a stalled, a looping, an unanswered-prompt and a budget-burning session, a queued run nothing
 * started, a session the cheap model judges drifting, and a healthy one. Five passes, the clock moving the
 * escalation interval between them. Named checks, run against the REAL rules (none may fail), then once per mutant
 * (that one rule broken) where the mutant's own check must fail:
 *
 *   stalled, looping, unanswered, burning, queue  each kind is seen first as its own signal
 *   order      each of the four sessions is escalated nudge → restart → stronger model → pause → reassign, each step
 *              written on the session with its light and filed in its person's inbox
 *   effects    the rungs did their work: a queued status-check turn, the running run handed back from its
 *              checkpoint, the stronger model recorded, the queued work parked by the pause's hold, a notification
 *   judgment   the scripted cheap model, asked on the Fast tier under the session's ledger context and the
 *              `supervisor` feature key, once per slot however many passes; its `drifting` becomes the signal
 *   healthy    the healthy session is left alone: no step, no item, green (the negative control)
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SupervisorActionKind, SupervisorSignalKind } from '@cuckcode/agent-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { attentionDb } from '../attention/repo.ts';
import { notificationsDb } from '../notifications/repo.ts';
import { workQueueDb } from '../work-queue/repo.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { serverEffects } from './effects.ts';
import { modelJudgment, SUPERVISOR_FEATURE_KEY } from './judgment.ts';
import { json, supervisorDb } from './repo.ts';
import { SUPERVISOR_RULES, type SupervisorRules } from './rules.ts';
import { supervise } from './service.ts';
import { configureSupervisor } from './state.ts';
import { keepAlive, makeFixture, scriptedJudge, type Fixture, type Kind } from './verify-supervisor.test-support.ts';

const MINUTE = 60_000;
const PASSES = 5;
const LADDER: readonly SupervisorActionKind[] = [
  'nudge',
  'restart_from_checkpoint',
  'stronger_model',
  'pause',
  'reassign',
];
/**
 * Spend alone never stops a reply (2026-12-20): a burning session is nudged, then goes to its person, and waits
 * there (reassign is the top rung).
 */
const SPEND_LADDER: readonly SupervisorActionKind[] = ['nudge', 'reassign'];
const ladderOf = (kind: Kind): readonly SupervisorActionKind[] => (kind === 'burning' ? SPEND_LADDER : LADDER);
const FIRST: Readonly<Partial<Record<Kind, SupervisorSignalKind>>> = {
  stalled: 'stalled',
  looping: 'looping',
  unanswered: 'unanswered_prompt',
  burning: 'budget_burn',
};

interface Observed {
  readonly f: Fixture;
  readonly judgeRequests: ReturnType<typeof scriptedJudge>['requests'];
}

const MUTANTS: readonly { readonly name: string; readonly breaks: string; readonly rules: SupervisorRules }[] = [
  { name: 'stall-from-now', breaks: 'stalled', rules: { ...SUPERVISOR_RULES, stallFromLastEvent: false } },
  { name: 'loop-counts-distinct', breaks: 'looping', rules: { ...SUPERVISOR_RULES, loopCountsRepeats: false } },
  { name: 'prompt-age-from-decided', breaks: 'unanswered', rules: { ...SUPERVISOR_RULES, promptAgeFromAsked: false } },
  { name: 'burn-all-time-progress', breaks: 'burning', rules: { ...SUPERVISOR_RULES, burnProgressInWindow: false } },
  { name: 'queue-wait-never-compared', breaks: 'queue', rules: { ...SUPERVISOR_RULES, queueWaitCompared: false } },
  { name: 'ladder-nudges-for-ever', breaks: 'order', rules: { ...SUPERVISOR_RULES, ladderClimbs: false } },
  { name: 'stall-gap-never-compared', breaks: 'healthy', rules: { ...SUPERVISOR_RULES, leavesHealthyAlone: false } },
  { name: 'judgment-ignored', breaks: 'judgment', rules: { ...SUPERVISOR_RULES, readsJudgment: false } },
];

describe('verify-supervisor', () => {
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-supervisor-'));
    t = await testServer({ PROJECTS_ROOT: root });
    await t.request('GET', '/health');
    // The queue's own worker would claim the fixture's runs; the checks read the queue as the supervisor left it.
    await workQueueOf(t.built.services).runner?.stop();
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const services = () => t.built.services;
  const eventsOf = (key: string) =>
    supervisorDb(services().db)
      .selectFrom('supervisor_events')
      .selectAll()
      .where('target_key', '=', key)
      .orderBy('at')
      .orderBy('id')
      .execute();

  async function run(rules: SupervisorRules, label: string): Promise<Observed> {
    const judge = scriptedJudge();
    configureSupervisor(services(), {
      rules,
      effects: serverEffects(services()),
      judgment: modelJudgment(() => judge.port),
    });
    const f = await makeFixture(t, label);
    for (let pass = 0; pass < PASSES; pass += 1) {
      if (pass > 0) {
        t.advance(5 * MINUTE);
        await keepAlive(services(), f);
      }
      await supervise(services());
    }
    return { f, judgeRequests: judge.requests };
  }

  const CHECKS: Readonly<Record<string, (o: Observed) => Promise<void>>> = {
    stalled: (o) => firstSignal(o, 'stalled'),
    looping: (o) => firstSignal(o, 'looping'),
    unanswered: (o) => firstSignal(o, 'unanswered'),
    burning: (o) => firstSignal(o, 'burning'),
    async queue(o) {
      const [first] = await eventsOf(`run:${o.f.stuckRunId}`);
      expect(first === undefined ? null : json(first.signal).kind, 'the queued run is seen as stuck').toBe(
        'queue_stuck',
      );
    },
    async order(o) {
      for (const kind of Object.keys(FIRST) as Kind[]) {
        const events = await eventsOf(`session:${o.f.sessions[kind]}`);
        const ladder = ladderOf(kind);
        expect(
          events.map((event) => json(event.action).kind),
          `${kind}: the ladder in order`,
        ).toEqual(ladder);
        expect(
          events.map((event) => event.health),
          `${kind}: the light`,
        ).toEqual(kind === 'burning' ? ['amber', 'red'] : ['amber', 'amber', 'amber', 'red', 'red']);
        expect(new Set(events.map((event) => event.session_id)), `${kind}: written on the session`).toEqual(
          new Set([o.f.sessions[kind]]),
        );
        const items = await attentionDb(services().db)
          .selectFrom('attention_items')
          .select(['id', 'kind'])
          .where(
            'id',
            'in',
            events.map((event) => event.attention_id ?? ''),
          )
          .execute();
        expect(items.length, `${kind}: every step in the inbox`).toBe(ladder.length);
        expect(new Set(items.map((item) => item.kind))).toEqual(new Set(['supervisor']));
      }
    },
    async effects(o) {
      const queue = workQueueDb(services().db);
      const nudges = await queue
        .selectFrom('work_runs')
        .select(['work', 'state'])
        .where('dedupe_key', 'like', 'supervisor:nudge:%')
        .where('user_id', '=', o.f.owner.userId)
        .execute();
      const inputs = nudges.map((row) => json(row.work)).map((work) => (work.kind === 'turn' ? work.input : ''));
      expect(
        inputs.some((input) => input.startsWith('Status check')),
        'a status-check turn was queued',
      ).toBe(true);
      const handed = await queue
        .selectFrom('work_runs')
        .selectAll()
        .where('id', '=', o.f.stalledRunId)
        .executeTakeFirstOrThrow();
      expect(handed.state, 'restart handed the running run back to the queue').toBe('queued');
      expect(handed.checkpoint, 'from its last finished step').toBe('turn:started');
      const target = await supervisorDb(services().db)
        .selectFrom('supervisor_targets')
        .selectAll()
        .where('target_key', '=', `session:${o.f.sessions.stalled}`)
        .executeTakeFirstOrThrow();
      expect(target.model_override, 'one tier up the coder chain').toBe('anthropic/claude-opus-5-5');
      const held = await workQueueOf(services()).parkCheck(handed);
      expect(held?.kind, 'the pause holds the queued work').toBe('waiting_on_person');
      expect(held !== null && 'attentionId' in held ? held.attentionId : null).toBe(target.hold_attention_id);
      const told = await notificationsDb(services().db)
        .selectFrom('notifications')
        .select('kind')
        .where('user_id', '=', o.f.owner.userId)
        .where('kind', '=', 'assignment')
        .execute();
      expect(told.length, 'reassign told the person').toBeGreaterThan(0);
    },
    async judgment(o) {
      const [first] = await eventsOf(`session:${o.f.sessions.drifting}`);
      expect(first === undefined ? null : json(first.signal).kind, 'drifting is the judgment’s signal').toBe(
        'drifting',
      );
      expect(first === undefined ? null : json(first.signal).source).toBe('judgment');
      expect(first === undefined ? null : json(first.ledger)).toEqual({
        kind: 'session',
        projectId: o.f.projectId,
        sessionId: o.f.sessions.drifting,
      });
      const mine = new Set([o.f.sessions.healthy, o.f.sessions.drifting]);
      const asked = o.judgeRequests.filter(
        (request) => 'sessionId' in request.ledger && mine.has(request.ledger.sessionId),
      );
      expect(
        asked.every((request) => request.tier?.tier === 'fast'),
        'on the Fast tier',
      ).toBe(true);
      // Two running sessions with no mechanical signal (healthy, drifting), judged at minutes 0 and 15 of the 20.
      expect(asked.length, 'one judgment per session per 12-minute slot').toBe(4);
      expect(SUPERVISOR_FEATURE_KEY).toBe('supervisor');
    },
    async healthy(o) {
      const key = `session:${o.f.sessions.healthy}`;
      expect(await eventsOf(key), 'no step for the healthy session').toEqual([]);
      const target = await supervisorDb(services().db)
        .selectFrom('supervisor_targets')
        .select('health')
        .where('target_key', '=', key)
        .executeTakeFirst();
      expect(target?.health ?? 'green').toBe('green');
    },
  };

  async function firstSignal(o: Observed, kind: Kind): Promise<void> {
    const [first] = await eventsOf(`session:${o.f.sessions[kind]}`);
    expect(first === undefined ? null : json(first.signal).kind, `${kind}: its own signal first`).toBe(FIRST[kind]);
  }

  it('every check passes against the real rules', async () => {
    const observed = await run(SUPERVISOR_RULES, 'real');
    for (const [name, check] of Object.entries(CHECKS)) await expect(check(observed), name).resolves.toBeUndefined();
  });

  for (const mutant of MUTANTS) {
    it(`mutant ${mutant.name} is caught by ${mutant.breaks}`, async () => {
      const observed = await run(mutant.rules, mutant.name);
      const check = CHECKS[mutant.breaks];
      if (check === undefined) throw new Error(`no check ${mutant.breaks}`);
      await expect(check(observed)).rejects.toThrow();
    });
  }
});
