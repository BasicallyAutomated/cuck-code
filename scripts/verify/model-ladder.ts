/**
 * verify-model-ladder (A2.39): one ordered list of model + effort entries, a Fast router that reads it, a routing mode,
 * and one entry up after a failure, with the tiers underneath. Each check runs a REAL crew (createRuntime over fake
 * ports, the crew, its ladder routing) with a scripted model, then each MUTANT (one decision broken in one specific
 * way) must be caught by at least one check, or the proof proves nothing.
 *
 *   - the router reads the list (every open entry, its description and examples, in order) and its answer decides
 *   - escalation: a failure (a rejected review, a failed check, a supervisor "stuck") moves the task up ONE entry
 *   - mode off: the agent's pick stands and no router call is made; mode on: the router decides, the pick is recorded
 *   - effort: the entry's effort is what each model call asks for
 *   - the tiers stay underneath: Frontier only through a way in, a cap parks, the top parks with its reason
 *   - the crew card says which entry and why
 *
 *   node scripts/verify/model-ladder.ts
 */
import type { ModelEvent, ModelRequest } from '@cuckcode/agent-runtime';
import {
  createLadderRouting,
  LADDER_REVIEW_REASON,
  LADDER_ROUTER_REASON,
  type LadderDecisions,
  type LadderRouting,
  type LadderSpec,
  type SubagentOutcome,
} from '@cuckcode/agent-runtime/subagents';
import { done } from '@cuckcode/agent-runtime/testing';
import {
  assignEntry,
  assignmentAt,
  catalogueOf,
  climbLadder,
  DEFAULT_LADDER,
  routerPrompt,
  type LadderEffort,
  type RoutingMode,
} from '@cuckcode/model-routing';
import { fixture, say, spec } from '../../packages/agent-runtime/src/subagents/fixture.test-support.ts';

const catalogue = catalogueOf();

interface Impl {
  readonly decide: Required<LadderDecisions>;
  /** Wraps the routing (a mutant that drops the effort, say). */
  readonly wrap: (routing: LadderRouting) => LadderRouting;
}
const REAL: Impl = { decide: { assignEntry, climbLadder, routerPrompt }, wrap: (routing) => routing };

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const answer = (text: string): readonly ModelEvent[] => [{ type: 'text.delta', text }, done('end_turn', 'fast')];

/** The router's and reviewers' model: it answers by what the call is for, and remembers every call. */
function ladderModel(route: string | null, verdicts: readonly ('pass' | 'fail')[]) {
  const requests: ModelRequest[] = [];
  let review = 0;
  return {
    requests,
    async *stream(request: ModelRequest) {
      requests.push(request);
      await Promise.resolve();
      if (request.tier?.reason === LADDER_ROUTER_REASON) {
        for (const event of answer(route === null ? 'no idea' : JSON.stringify({ entry: route, reason: 'matches it' })))
          yield event;
        return;
      }
      if (request.tier?.reason === LADDER_REVIEW_REASON) {
        const verdict = verdicts[review] ?? 'pass';
        review += 1;
        for (const event of answer(JSON.stringify({ verdict, reason: verdict === 'pass' ? 'fine' : 'missed it' })))
          yield event;
        return;
      }
      throw new Error(`unexpected ladder call: ${request.tier?.reason ?? 'no reason'}`);
    },
  };
}

interface Run {
  readonly worker: ModelRequest[];
  readonly ladder: ModelRequest[];
  readonly outcome: SubagentOutcome;
  readonly reason: string | null;
}

/** One subagent through a real crew on the shipped ladder. */
async function run(
  impl: Impl,
  options: {
    readonly mode: RoutingMode;
    readonly route: string | null;
    readonly verdicts?: readonly ('pass' | 'fail')[];
    readonly entry?: string;
    readonly role?: LadderSpec['role'];
    /** The supervisor marks the subagent stuck on every call (the A2b.8 hook). */
    readonly stuck?: boolean;
  },
): Promise<Run> {
  const model = ladderModel(options.route, options.verdicts ?? []);
  const routing = impl.wrap(
    createLadderRouting({
      config: { ladder: DEFAULT_LADDER, mode: options.mode, catalogue },
      model,
      decide: impl.decide,
    }),
  );
  const worker: ModelRequest[] = [];
  const f = await fixture({
    limit: null,
    ladder: routing,
    behaviour: (_call, request, session) => {
      worker.push(request);
      if (options.stuck === true) routing.supervisorStuck(session.id);
      return say('finished the task');
    },
  });
  const subagent: LadderSpec = {
    ...spec({ role: options.role ?? 'coder', title: 'fix the date test', task: 'The date test fails at midnight.' }),
    ...(options.entry === undefined ? {} : { entry: options.entry }),
  };
  const handle = await f.crew.start({ parentSessionId: f.root.id, spec: subagent });
  const outcome = await handle.outcome;
  const reason = f.crew.snapshot().members.find((member) => member.id === handle.subagentId)?.modelReason ?? null;
  return { worker, ladder: model.requests, outcome, reason };
}

const effortOf = (request: ModelRequest | undefined): LadderEffort | null =>
  (request as (ModelRequest & { readonly effort?: LadderEffort | null }) | undefined)?.effort ?? null;

type Check = (impl: Impl) => Promise<void> | void;

const checks: Record<string, Check> = {
  'the router reads the list: every open entry with its description and examples, in order'(impl) {
    const prompt = impl.decide.routerPrompt(DEFAULT_LADDER, catalogue, {
      title: 't',
      task: 'x',
      role: 'coder',
      paths: [],
    });
    let last = -1;
    for (const entry of DEFAULT_LADDER.entries.filter((value) => value.id !== 'fable-high')) {
      const at = prompt.user.indexOf(`id "${entry.id}"`);
      expect(at > last, `${entry.id} is listed, after the entry before it`);
      last = at;
      expect(prompt.user.includes(entry.description), `${entry.id}'s description is shown`);
      for (const example of entry.examples) expect(prompt.user.includes(example), `example "${example}" is shown`);
    }
    expect(!prompt.user.includes('fable-high'), 'a frontier entry is not offered without a way in');
  },
  async 'mode on: the router assigns the entry; its model, effort and tier are what every call asks for'(impl) {
    const result = await run(impl, { mode: 'on', route: 'sonnet-high', role: 'explorer', entry: 'opus-max' });
    const router = result.ladder.filter((request) => request.tier?.reason === LADDER_ROUTER_REASON);
    expect(router.length === 1, `one router call (${String(router.length)})`);
    expect(router[0]?.tier?.tier === 'fast', 'the router runs on the fast tier');
    const first = result.worker[0];
    expect(first?.modelId === 'anthropic/claude-sonnet-5-5', `the call asked for ${first?.modelId ?? 'nothing'}`);
    expect(effortOf(first) === 'high', `with effort ${effortOf(first) ?? 'none'} (the entry's high)`);
    expect(first?.tier?.tier === 'standard', 'inside the entry model tier');
    expect(
      result.reason?.includes('entry 3 of 6 (sonnet-high') === true,
      `the card names the entry: ${result.reason ?? ''}`,
    );
    expect(
      result.reason?.includes('the agent asked for opus-max') === true,
      "the agent's pick is recorded, not obeyed",
    );
  },
  async 'mode off: the agent picks from the list and no router call is made'(impl) {
    const picked = await run(impl, { mode: 'off', route: 'haiku-low', role: 'explorer', entry: 'opus-high' });
    expect(picked.ladder.length === 0, `no router call (${String(picked.ladder.length)})`);
    expect(
      picked.worker[0]?.modelId === 'anthropic/claude-opus-5-5',
      `the agent's opus-high ran (${picked.worker[0]?.modelId ?? ''})`,
    );
    expect(picked.reason?.includes("the agent's pick") === true, `the card says whose pick: ${picked.reason ?? ''}`);
    const stranger = await run(impl, { mode: 'off', route: null, role: 'explorer', entry: 'gpt-nine' });
    expect(
      stranger.worker[0]?.modelId === 'anthropic/claude-haiku-5-5',
      'an id off the list falls to the rules (explore: fast)',
    );
  },
  async 'effort: each entry sends its own effort'(impl) {
    for (const [id, effort] of [
      ['haiku-low', 'low'],
      ['sonnet-medium', 'medium'],
      ['opus-max', 'max'],
    ] as const) {
      const result = await run(impl, { mode: 'off', route: null, role: 'explorer', entry: id });
      expect(effortOf(result.worker[0]) === effort, `${id} sent effort ${effortOf(result.worker[0]) ?? 'none'}`);
    }
  },
  async 'escalation: a rejected review moves the task up exactly one entry, and it runs again there'(impl) {
    const result = await run(impl, { mode: 'on', route: 'haiku-low', verdicts: ['fail', 'pass'] });
    const models = result.worker.map((request) => request.modelId);
    expect(
      models.join(',') === 'anthropic/claude-haiku-5-5,anthropic/claude-sonnet-5-5',
      `attempts ran on ${models.join(', ')}`,
    );
    expect(effortOf(result.worker[1]) === 'medium', "the second attempt carries sonnet-medium's effort");
    const reviews = result.ladder.filter((request) => request.tier?.reason === LADDER_REVIEW_REASON);
    expect(
      reviews.map((request) => request.modelId).join(',') === 'anthropic/claude-sonnet-5-5,anthropic/claude-sonnet-5-5',
      `each review ran on the entry above (${reviews.map((request) => request.modelId).join(', ')})`,
    );
    expect(result.outcome.status === 'done', `done after the climb (${result.outcome.status})`);
    expect(result.reason?.includes('entry 2 of 6 (sonnet-medium') === true, `card: ${result.reason ?? ''}`);
    expect(result.reason?.includes('up one entry') === true, 'the card says why it moved');
  },
  'escalation: every failure is one entry up; frontier only after strong failed twice; the top parks'(impl) {
    let current = assignmentAt(DEFAULT_LADDER, catalogue, 0, 'router', 'start');
    const path: string[] = [];
    for (let step = 0; step < 8 && current !== null; step += 1) {
      const decision = impl.decide.climbLadder(current, DEFAULT_LADDER, catalogue, 'verifier-failed');
      path.push(decision.kind === 'park' ? 'park' : decision.assignment.entryId);
      current = decision.kind === 'park' ? null : decision.assignment;
    }
    const expected = 'sonnet-medium,sonnet-high,opus-high,opus-max,fable-high,park';
    expect(path.join(',') === expected, `path ${path.join(',')} (expected ${expected})`);
    const capped = assignmentAt(DEFAULT_LADDER, catalogue, 2, 'router', 'x');
    expect(
      capped !== null &&
        impl.decide.climbLadder(capped, DEFAULT_LADDER, catalogue, 'supervisor-stuck', { cap: 'standard' }).kind ===
          'park',
      'a cap at standard parks instead of moving to a strong entry',
    );
  },
  async 'a supervisor "stuck" climbs too: strong retries once, frontier opens after strong failed twice, the top parks'(
    impl,
  ) {
    const result = await run(impl, { mode: 'off', route: null, entry: 'opus-max', role: 'explorer', stuck: true });
    const models = result.worker.map((request) => request.modelId?.replace('anthropic/claude-', '') ?? '?');
    expect(models.join(',') === 'opus-5-5,opus-5-5,fable-5-1', `attempts ran on ${models.join(', ')}`);
    expect(result.outcome.status === 'failed', `parked work is not done (${result.outcome.status})`);
    expect(result.outcome.error?.includes('parked for a person') === true, `why: ${result.outcome.error ?? ''}`);
  },
  async 'frontier stays underneath: a router answer of a frontier entry is not obeyed without a way in'(impl) {
    const result = await run(impl, { mode: 'on', route: 'fable-high', role: 'explorer' });
    expect(result.worker[0]?.tier?.tier !== 'frontier', `ran at ${result.worker[0]?.tier?.tier ?? '?'}`);
    expect(result.reason?.includes('not open here') === true, `the card says why: ${result.reason ?? ''}`);
  },
};

const mutants: Record<string, Impl> = {
  'the router ignores the list (its answer is dropped)': {
    ...REAL,
    decide: { ...REAL.decide, assignEntry: (input) => assignEntry({ ...input, router: null }) },
  },
  'the router is shown no descriptions or examples': {
    ...REAL,
    decide: {
      ...REAL.decide,
      routerPrompt: (ladder, cat, task, gate) =>
        routerPrompt(
          { entries: ladder.entries.map((e) => ({ ...e, description: '-', examples: [] })) },
          cat,
          task,
          gate,
        ),
    },
  },
  'escalation skips an entry': {
    ...REAL,
    decide: {
      ...REAL.decide,
      climbLadder: (current, ladder, cat, failure, gate) => {
        const first = climbLadder(current, ladder, cat, failure, gate);
        return first.kind === 'climb' ? climbLadder(first.assignment, ladder, cat, failure, gate) : first;
      },
    },
  },
  'mode off is still enforced (the router decides anyway)': {
    ...REAL,
    decide: { ...REAL.decide, assignEntry: (input) => assignEntry({ ...input, mode: 'on' }) },
  },
  'the effort is dropped': {
    ...REAL,
    wrap: (routing) => ({ ...routing, modelChoice: (session) => ({ ...routing.modelChoice(session), effort: null }) }),
  },
  'frontier is assigned without a way in': {
    ...REAL,
    decide: { ...REAL.decide, assignEntry: (input) => assignEntry({ ...input, gate: { frontierEntry: 'person' } }) },
  },
};

let failed = false;
for (const [name, check] of Object.entries(checks)) {
  try {
    await check(REAL);
    process.stdout.write(`ok   ${name}\n`);
  } catch (error) {
    failed = true;
    process.stdout.write(`FAIL ${name}\n       ${error instanceof Error ? error.message : String(error)}\n`);
  }
}
let caught = 0;
for (const [mutantName, impl] of Object.entries(mutants)) {
  let caughtBy: string | null = null;
  for (const [checkName, check] of Object.entries(checks)) {
    try {
      await check(impl);
    } catch {
      caughtBy = checkName;
      break;
    }
  }
  if (caughtBy === null) {
    failed = true;
    process.stdout.write(`MISS mutant "${mutantName}" was NOT caught by any check\n`);
  } else {
    caught += 1;
    process.stdout.write(`caught  mutant "${mutantName}"  <-  ${caughtBy.slice(0, 80)}\n`);
  }
}
process.stdout.write(
  failed
    ? '\nverify-model-ladder: FAILED\n'
    : `\nverify-model-ladder: ${String(Object.keys(checks).length)} checks passed, ${String(caught)} mutants caught\n`,
);
process.exit(failed ? 1 : 0);
