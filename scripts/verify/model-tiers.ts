/**
 * verify-model-tiers (A2.32): the router decides how hard a task is, never the model asking.
 *
 *   - routing by signals: kind, hot paths, modules touched, earlier failures, a person's pick
 *   - a reasoned request: asking above the router needs a written reason; Frontier needs one of its three ways in
 *   - one-step escalation: Fast → Standard → Strong, never two at once; Strong → Frontier only after Strong failed twice
 *   - Frontier's three ways in (a person, Strong failed twice, a large plan), and the caps that park the task
 *   - a fallback keeps its tier: the chain walked for a tier offers only that tier's models; a capability skip is a hop
 *   - end to end: the tier the router picked is what the runtime's model call asks for, and what its step records
 *
 * Every check runs against the real decisions; then each MUTANT (one decision broken in one specific way) must be
 * caught by at least one check, or the proof proves nothing.
 *
 *   node scripts/verify/model-tiers.ts
 */
import {
  admitFrontier,
  createRuntime,
  escalate,
  requestTier,
  routeTask,
  type EscalationState,
  type TaskSignals,
} from '@cuckcode/agent-runtime';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import {
  catalogueOf,
  DEFAULT_CATALOGUE,
  walkChain,
  type CatalogueEntry,
  type ChainEntry,
  type FrontierBudget,
  type Tier,
} from '@cuckcode/model-routing';

interface Impl {
  readonly routeTask: typeof routeTask;
  readonly requestTier: typeof requestTier;
  readonly escalate: typeof escalate;
  readonly admitFrontier: typeof admitFrontier;
  readonly walkChain: typeof walkChain;
}

const REAL: Impl = { routeTask, requestTier, escalate, admitFrontier, walkChain };

type Check = (impl: Impl) => Promise<void> | void;

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const signals = (overrides: Partial<TaskSignals>): TaskSignals => ({
  kind: 'feature',
  paths: [],
  hotPaths: ['server/core/db/**', 'server/core/auth/**'],
  failures: {},
  personPick: null,
  ...overrides,
});

const BUDGET: FrontierBudget = {
  period: 'week',
  maxCostUsd: 50,
  maxCalls: 20,
  entries: ['person', 'strong-failed-twice', 'large-plan'],
};

const model = (id: string, tier: Tier, capabilities: CatalogueEntry['capabilities']): CatalogueEntry => ({
  id,
  vendor: 'anthropic',
  vendorModel: id,
  displayName: id,
  tier,
  tierSource: 'manual',
  capabilities,
  contextTokens: 100_000,
  maxOutputTokens: 8_000,
  price: null,
});

const checks: Record<string, Check> = {
  'routing by signals: each row of the tier table lands where the design says'(impl) {
    const cases: readonly [TaskSignals, Tier][] = [
      [signals({ kind: 'summary' }), 'fast'],
      [signals({ kind: 'explore', paths: ['src/a.ts'] }), 'fast'],
      [signals({ kind: 'feature', paths: ['src/features/code/a.ts', 'src/features/code/b.ts'] }), 'standard'],
      [signals({ kind: 'tests', paths: ['tests/unit/a.test.ts'] }), 'standard'],
      [signals({ kind: 'feature', paths: ['server/core/db/pool.ts'] }), 'strong'],
      [signals({ kind: 'feature', paths: ['a/x/1.ts', 'b/y/2.ts', 'c/z/3.ts', 'd/w/4.ts'] }), 'strong'],
      [signals({ kind: 'merge-conflict' }), 'strong'],
      [signals({ kind: 'large-plan' }), 'frontier'],
    ];
    for (const [input, tier] of cases) {
      const routed = impl.routeTask(input);
      expect(routed.tier === tier, `${input.kind} ${input.paths.join(',')}: routed ${routed.tier}, expected ${tier}`);
      expect(routed.reason.startsWith(tier), `the reason names the tier it gives (${routed.reason})`);
    }
  },
  'routing by signals: a failure moves the next attempt up, a person pick wins over every rule'(impl) {
    expect(impl.routeTask(signals({ kind: 'summary', failures: { fast: 1 } })).tier === 'standard', 'fast failed once');
    expect(impl.routeTask(signals({ failures: { standard: 1 } })).tier === 'strong', 'standard failed once');
    expect(impl.routeTask(signals({ failures: { strong: 2 } })).tier === 'frontier', 'strong failed twice');
    const picked = impl.routeTask(signals({ kind: 'large-plan', personPick: 'standard' }));
    expect(picked.tier === 'standard' && picked.source === 'person', 'a person pick is the tier, sourced to them');
  },
  'a reasoned request: higher needs a reason and is recorded; lower is always allowed'(impl) {
    const routed = impl.routeTask(signals({ paths: ['src/a.ts'] }));
    expect(routed.tier === 'standard', 'baseline standard');
    const bare = impl.requestTier(routed, { tier: 'strong', reason: '  ' }, null);
    expect(!bare.ok, 'asking for strong with no reason is refused');
    const reasoned = impl.requestTier(routed, { tier: 'strong', reason: 'the lock order spans two modules' }, null);
    expect(
      reasoned.ok && reasoned.tier === 'strong' && reasoned.recorded.reason === 'the lock order spans two modules',
      'a reasoned request is granted and its reason recorded',
    );
    const lower = impl.requestTier(routed, { tier: 'fast', reason: '' }, null);
    expect(lower.ok && lower.tier === 'fast', 'asking lower needs no reason');
    const none = impl.requestTier(routed, null, null);
    expect(none.ok && none.tier === 'standard', 'no request keeps the router tier');
  },
  "Frontier's three ways in: a request needs one of them; each opens the tier"(impl) {
    const routed = impl.routeTask(signals({ paths: ['src/a.ts'] }));
    const closed = impl.requestTier(routed, { tier: 'frontier', reason: 'it is hard' }, null);
    expect(!closed.ok, 'a reason alone does not open frontier');
    for (const entry of ['person', 'strong-failed-twice', 'large-plan'] as const) {
      const open = impl.requestTier(routed, { tier: 'frontier', reason: 'needs it' }, entry);
      expect(open.ok && open.tier === 'frontier', `the ${entry} way in opens frontier`);
      expect(impl.admitFrontier(entry, { sessionCalls: 0, periodCalls: 0, periodCostUsd: 0 }, BUDGET).ok, 'admitted');
    }
    const shut = impl.admitFrontier(
      'large-plan',
      { sessionCalls: 0, periodCalls: 0, periodCostUsd: 0 },
      {
        ...BUDGET,
        entries: ['person'],
      },
    );
    expect(!shut.ok, 'a way in the project closed stays closed');
  },
  'one-step escalation: never two tiers at once; strong retries once, then frontier; past it the task parks'(impl) {
    let state: EscalationState = { tier: 'fast', failures: {} };
    const path: string[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const decision = impl.escalate(state);
      path.push(decision.kind === 'park' ? 'park' : `${decision.kind}:${decision.tier}`);
      if (decision.kind === 'park') break;
      state = decision.state;
    }
    const expected = ['escalate:standard', 'escalate:strong', 'retry:strong', 'escalate:frontier', 'park'];
    expect(path.join(' ') === expected.join(' '), `escalation path ${path.join(' ')} (expected ${expected.join(' ')})`);
    const capped = impl.escalate({ tier: 'standard', failures: {} }, 'standard');
    expect(capped.kind === 'park', 'a cap at standard parks instead of escalating');
  },
  'the caps park the task: per-session calls, the period count and the period spend'(impl) {
    const fresh = { sessionCalls: 0, periodCalls: 0, periodCostUsd: 0 };
    expect(impl.admitFrontier('person', { ...fresh, sessionCalls: 2 }, BUDGET).ok, 'two calls are under the cap');
    expect(!impl.admitFrontier('person', { ...fresh, sessionCalls: 3 }, BUDGET).ok, 'the third call is the cap');
    expect(!impl.admitFrontier('person', { ...fresh, periodCalls: 20 }, BUDGET).ok, 'the period count is a cap');
    expect(!impl.admitFrontier('person', { ...fresh, periodCostUsd: 50 }, BUDGET).ok, 'the period spend is a cap');
    expect(impl.admitFrontier('person', { ...fresh, periodCostUsd: 49.99 }, BUDGET).ok, 'just under the spend runs');
  },
  'a fallback keeps its tier: the chain offers only the tier asked for, a skipped model is a hop'(impl) {
    const catalogue = catalogueOf([
      model('s1', 'standard', ['tools']),
      model('s2', 'standard', []),
      model('s3', 'standard', ['tools', 'images']),
      model('g1', 'strong', ['tools']),
    ]);
    const entries: ChainEntry[] = [{ modelId: 's1' }, { modelId: 's2' }, { modelId: 'g1' }, { modelId: 's3' }];
    const walk = impl.walkChain(entries, catalogue, {
      needs: ['tools'],
      tier: 'standard',
      now: '2026-11-13T00:00:00Z',
    });
    expect(walk !== null, 'a standard walk exists');
    const ids = walk?.candidates.map((candidate) => candidate.modelId) ?? [];
    expect(ids.join(',') === 's1,s3', `candidates ${ids.join(',')}: only standard models with tools, in order`);
    expect(
      walk?.skipped.some((hop) => hop.modelId === 's2' && hop.trigger === 'missing-capability') === true,
      'the model without tools is a recorded hop',
    );
    const none = impl.walkChain([{ modelId: 'g1' }], catalogue, { needs: [], tier: 'standard', now: 'x' });
    expect(none === null, 'no standard model: no walk (never a strong one in its place)');
    const shipped = impl.walkChain(
      DEFAULT_CATALOGUE.map((entry) => ({ modelId: entry.id })),
      catalogueOf(),
      { needs: [], tier: 'fast', now: 'x' },
    );
    expect(
      shipped?.candidates.every((candidate) => candidate.tier === 'fast') === true,
      'the shipped catalogue walked for fast offers only fast models',
    );
  },
  async 'end to end: the routed tier is what the model call asks for and what the step records'(impl) {
    const routed = impl.routeTask(signals({ kind: 'feature', paths: ['server/core/auth/session.ts'] }));
    const finished = done('end_turn', 'strong-model');
    const model = scriptedModel([[finished.type === 'done' ? { ...finished, tier: 'strong' } : finished]]);
    const runtime = createRuntime(fakePorts({ model }), CODE_PROFILE, {
      jsonSchemaOf: () => ({ type: 'object' }),
      tier: () => ({ tier: routed.tier, reason: routed.reason }),
    });
    const session = await runtime.createSession({
      projectId: 'p',
      title: 't',
      ceiling: { max: 'acceptEdits', reason: 'keys' },
    });
    const turn = await runtime.runTurn(
      session.id,
      'harden the session cookie',
      { emit: () => undefined, askPerson: () => Promise.resolve('deny') },
      new AbortController().signal,
    );
    const asked = model.requests[0]?.tier;
    expect(asked?.tier === 'strong', `the call asked for ${asked?.tier ?? 'nothing'} (routed ${routed.tier})`);
    expect(asked?.reason === routed.reason, 'with the router reason');
    const step = turn.steps.find((candidate) => candidate.kind === 'model');
    expect(step?.kind === 'model' && step.tier === 'strong', 'the model step records the tier that answered');
  },
};

const mutants: Record<string, Impl> = {
  'routing ignores hot paths': {
    ...REAL,
    routeTask: (input) => routeTask({ ...input, hotPaths: [] }),
  },
  'routing never reads earlier failures': {
    ...REAL,
    routeTask: (input) => routeTask({ ...input, failures: {} }),
  },
  'a person pick is ignored': {
    ...REAL,
    routeTask: (input) => routeTask({ ...input, personPick: null }),
  },
  'a higher tier is granted without a reason': {
    ...REAL,
    requestTier: (routed, request, entry) =>
      requestTier(
        routed,
        request === null ? null : { ...request, reason: (request.reason ?? '').trim() === '' ? 'x' : request.reason },
        entry,
      ),
  },
  'frontier opens on a reason alone': {
    ...REAL,
    requestTier: (routed, request, entry) => requestTier(routed, request, entry ?? 'person'),
  },
  'escalation jumps two tiers': {
    ...REAL,
    escalate: (state, cap) => {
      const first = escalate(state, cap);
      return first.kind === 'escalate' ? escalate({ tier: first.tier, failures: {} }, cap) : first;
    },
  },
  'strong goes to frontier after one failure': {
    ...REAL,
    escalate: (state, cap) =>
      escalate(state.tier === 'strong' ? { ...state, failures: { ...state.failures, strong: 1 } } : state, cap),
  },
  'the session cap is not counted': {
    ...REAL,
    admitFrontier: (entry, use, budget, cap) => admitFrontier(entry, { ...use, sessionCalls: 0 }, budget, cap),
  },
  'the period spend is not counted': {
    ...REAL,
    admitFrontier: (entry, use, budget, cap) => admitFrontier(entry, { ...use, periodCostUsd: 0 }, budget, cap),
  },
  'a fallback leaves its tier': {
    ...REAL,
    walkChain: (entries, catalogue, options) => {
      const walk = walkChain(entries, catalogue, options);
      const { tier: _tier, ...untiered } = options;
      const all = walkChain(entries, catalogue, untiered);
      if (all === null) return walk;
      const everyCapable = entries
        .map((entry) => catalogue.get(entry.modelId))
        .filter((entry): entry is CatalogueEntry => entry !== undefined)
        .filter((entry) => (options.needs ?? []).every((need) => entry.capabilities.includes(need)))
        .map((entry) => ({ modelId: entry.id, tier: entry.tier }));
      return { tier: options.tier ?? all.tier, candidates: everyCapable, skipped: all.skipped };
    },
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
    ? '\nverify-model-tiers: FAILED\n'
    : `\nverify-model-tiers: ${String(Object.keys(checks).length)} checks passed, ${String(caught)} mutants caught\n`,
);
process.exit(failed ? 1 : 0);
