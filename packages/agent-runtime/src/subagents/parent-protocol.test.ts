/**
 * The parent-by-request protocol reaches the model (./parent-protocol.ts, ../skills/builtin.ts), through a REAL
 * runtime (createRuntime over fake ports, the crew's tools offered with a resolver, as a host wires them):
 *
 *  - the starting context lists its pointer, and `use_skill` loads it, only where a parent may name a worker;
 *  - a person's plain request ("have qwen 3.8 fix …") puts the protocol in the turn's opening message, with the words
 *    the person named the worker by; an ordinary request, a subagent's brief and a runtime without a resolver do not;
 *  - a library skill of the same name replaces it, in the listing and in the turn.
 */
import { describe, expect, it } from 'vitest';
import type { ModelRequest } from '../ports.ts';
import type { LibrarySkill, SkillSource } from '../skills/library.ts';
import type { WorkerModel } from '../types.ts';
import { callTool, fixture, lastResult, say, spec, type Behaviour } from './fixture.test-support.ts';
import { PARENT_BY_REQUEST, PARENT_BY_REQUEST_SKILL } from './parent-protocol.ts';
import type { WorkerTools } from './tools.ts';
import { FRONTIER_SESSION_CAP, routeTask } from '../loop/tiers.ts';
import { ROLE_KIND } from './routing.ts';
import {
  admitNamedWorker,
  decideEscalation,
  DEFAULT_CORRECTION_ROUNDS,
  DEFAULT_ESCALATION_FRONTIER,
  FRONTIER_AFTER_STRONG_ROUNDS,
  type EscalationInput,
} from './worker.ts';

const QWEN: WorkerModel = {
  modelId: 'fireworks/qwen3p8-coder',
  displayName: 'Qwen 3.8 Coder',
  tier: 'fast',
  asked: 'qwen 3.8',
  effort: null,
};
const workers: WorkerTools = {
  resolve: (asked) => Promise.resolve({ ok: true, model: { ...QWEN, asked }, exact: false }),
};

const opening = (request: ModelRequest | undefined): string =>
  (request?.messages.at(-1)?.content ?? []).map((part) => (part.type === 'text' ? part.text : '')).join('\n');

/** The root's first model request for `prompt`, with or without a resolver. */
async function firstRequest(prompt: string, withWorkers: boolean): Promise<ModelRequest | undefined> {
  const requests: ModelRequest[] = [];
  const f = await fixture({
    limit: null,
    ...(withWorkers ? { workers } : {}),
    behaviour: (_n, request) => {
      requests.push(request);
      return say('ok');
    },
  });
  await f.runRoot(prompt);
  return requests[0];
}

const POINTER = `- ${PARENT_BY_REQUEST} (built-in): Direct another model as your worker`;

describe('the parent-by-request skill reaches the parent', () => {
  it('a plain request puts the protocol in the opening message, with the worker the person named', async () => {
    const request = await firstRequest('Have qwen 3.8 fix the date test in src/date.ts', true);
    const text = opening(request);
    expect(text).toContain('Have qwen 3.8 fix the date test');
    expect(text).toContain(`<skill name="${PARENT_BY_REQUEST}" level="built-in" version="1">`);
    expect(text).toContain('The person asked for this worker: **qwen 3.8**.');
    expect(text).toContain(`At most ${String(DEFAULT_CORRECTION_ROUNDS)} correction rounds`);
    expect(request?.system).toContain(POINTER);
    expect(request?.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['start_subagent', 'wait_for_subagent', 'message_subagent', 'use_skill']),
    );
  });

  it('an ordinary request gets the pointer only, never the protocol', async () => {
    const request = await firstRequest('what is qwen 3.8 good at?', true);
    expect(opening(request)).not.toContain('<skill');
    expect(request?.system).toContain(POINTER);
  });

  it('`/parent-by-request qwen 3.8` runs it by name too', async () => {
    const text = opening(await firstRequest('/parent-by-request qwen 3.8', true));
    expect(text).toContain('The person asked for this worker: **qwen 3.8**.');
  });

  it('the control: without a resolver there is no pointer, no protocol and nothing to load', async () => {
    const request = await firstRequest('Have qwen 3.8 fix the date test in src/date.ts', false);
    expect(opening(request)).not.toContain('<skill');
    expect(request?.system ?? '').not.toContain(PARENT_BY_REQUEST);
    expect(request?.tools.map((tool) => tool.name)).not.toContain('use_skill');
  });

  it('use_skill loads it when the model decides a paraphrase asks for it', async () => {
    const requests: ModelRequest[] = [];
    const behaviour: Behaviour = (n, request) => {
      requests.push(request);
      return n === 1 ? callTool('use_skill', { name: PARENT_BY_REQUEST, arguments: 'the qwen box' }) : say('ok');
    };
    const f = await fixture({ limit: null, workers, behaviour });
    await f.runRoot('the qwen box can take this one; keep an eye on it');
    const loaded = lastResult(requests[1] as ModelRequest) as { readonly instructions?: string };
    expect(loaded.instructions).toContain('The person asked for this worker: **the qwen box**.');
  });

  it("a subagent's brief never triggers it (a worker is briefed, it takes no requests)", async () => {
    const briefs: string[] = [];
    const f = await fixture({
      limit: null,
      workers,
      behaviour: (_n, request, session) => {
        if (session.subagent !== null) briefs.push(opening(request));
        return say('done');
      },
    });
    const handle = await f.crew.start({
      parentSessionId: f.root.id,
      spec: spec({ task: 'Have qwen 3.8 fix the date test.', worker: QWEN }),
    });
    await handle.outcome;
    expect(briefs).toHaveLength(1);
    expect(briefs[0]).not.toContain('<skill');
  });
});

describe("a worker's own session is never offered the protocol", () => {
  it('its starting context does not list it and use_skill does not load it, though its brief quotes the request', async () => {
    const worker: ModelRequest[] = [];
    const f = await fixture({
      limit: null,
      workers,
      behaviour: (_n, request, session) => {
        if (session.subagent === null) return say('ok');
        worker.push(request);
        return worker.length === 1
          ? callTool('use_skill', { name: PARENT_BY_REQUEST, arguments: 'qwen 3.8' })
          : say('done');
      },
    });
    const handle = await f.crew.start({
      parentSessionId: f.root.id,
      spec: spec({ task: 'The person said: have qwen 3.8 fix the date test. Fix it.', worker: QWEN }),
    });
    await handle.outcome;
    expect(worker[0]?.system ?? '').not.toContain(PARENT_BY_REQUEST);
    const loaded = lastResult(worker[1] as ModelRequest) as { readonly ok?: boolean; readonly reason?: string };
    expect(JSON.stringify(loaded)).toContain('no skill named parent-by-request');
  });
});

describe('a library skill of the same name replaces the built-in one', () => {
  const own: LibrarySkill = {
    ...PARENT_BY_REQUEST_SKILL,
    id: 'k1',
    level: 'org',
    version: 4,
    description: 'Our way of directing a worker.',
    body: 'Our own protocol for $ARGUMENTS.',
  };
  const source: SkillSource = { skillsFor: () => Promise.resolve([own]) };

  it('in the listing and in the turn', async () => {
    const requests: ModelRequest[] = [];
    const f = await fixture({
      limit: null,
      workers,
      skills: source,
      behaviour: (_n, request) => {
        requests.push(request);
        return say('ok');
      },
    });
    await f.runRoot('have qwen do it');
    expect(requests[0]?.system).toContain(`- ${PARENT_BY_REQUEST} (org): Our way of directing a worker.`);
    expect(requests[0]?.system).not.toContain(POINTER);
    expect(opening(requests[0])).toContain('Our own protocol for qwen.');
    expect(opening(requests[0])).not.toContain('level="built-in"');
  });
});

describe('the skill says what the escalation chart does (no drift between text and code)', () => {
  const body = PARENT_BY_REQUEST_SKILL.body.replace(/\s+/g, ' ');
  const base: EscalationInput = {
    reason: 'out of its depth',
    from: { subagentId: 'w1', modelId: QWEN.modelId, tier: 'fast', rounds: 0 },
    to: { modelId: null, tier: 'standard' },
    personFrontier: false,
    frontier: { use: { sessionCalls: 0, periodCostUsd: 0, periodCalls: 0 }, budget: DEFAULT_ESCALATION_FRONTIER },
  };

  it('names the numbers the code uses', () => {
    expect(body).toContain(`At most ${String(DEFAULT_CORRECTION_ROUNDS)} correction rounds per worker`);
    expect(body).toContain(`a Strong one that spent ${String(FRONTIER_AFTER_STRONG_ROUNDS)} rounds`);
    expect(body).toContain(`At most ${String(FRONTIER_SESSION_CAP)} Frontier calls a session`);
  });

  it('every rule it states holds in decideEscalation', () => {
    // "Never down", "a written reason": refused.
    expect(
      decideEscalation({ ...base, from: { ...base.from, tier: 'standard' }, to: { modelId: null, tier: 'fast' } }).ok,
    ).toBe(false);
    expect(decideEscalation({ ...base, reason: ' ' }).ok).toBe(false);
    // "accepts a jump of more than one tier with any reason": Fast → Strong passes (the one-tier rule is the parent's).
    expect(decideEscalation({ ...base, to: { modelId: null, tier: 'strong' } }).ok).toBe(true);
    // "a stronger model within the same tier".
    expect(decideEscalation({ ...base, to: { modelId: 'x', tier: 'fast' } }).ok).toBe(true);
    // Frontier: the person, or a Strong worker past its rounds; nothing else.
    const frontier = { ...base, to: { modelId: null, tier: 'frontier' as const } };
    const strong = (rounds: number) => ({ ...frontier, from: { ...base.from, tier: 'strong' as const, rounds } });
    expect(decideEscalation(frontier).ok).toBe(false);
    expect(decideEscalation(strong(FRONTIER_AFTER_STRONG_ROUNDS - 1)).ok).toBe(false);
    expect(decideEscalation(strong(FRONTIER_AFTER_STRONG_ROUNDS)).ok).toBe(true);
    expect(decideEscalation({ ...frontier, personFrontier: true }).ok).toBe(true);
    const capped = {
      ...frontier,
      personFrontier: true,
      frontier: { ...base.frontier, use: { sessionCalls: FRONTIER_SESSION_CAP, periodCostUsd: 0, periodCalls: 0 } },
    };
    expect(decideEscalation(capped).ok).toBe(false);
  });

  it('what it says of a NEW named worker holds in admitNamedWorker', () => {
    expect(body).toContain("A model above the tier the task's role routes to needs `reason`");
    expect(body).toContain("A Frontier model starts only when the person's own message named it");
    // A coder routes to Standard, the start's own baseline (./tools.ts › workerOfStart).
    const routed = routeTask({ kind: ROLE_KIND.coder, paths: [], hotPaths: [], failures: {}, personPick: null });
    expect(routed.tier).toBe('standard');
    const named = (tier: WorkerModel['tier'], reason: string | null, personFrontier = false) =>
      admitNamedWorker({ routed, to: { ...QWEN, tier }, reason, personFrontier, frontier: base.frontier }).ok;
    // At or below the routed tier: the parent's pick. Above it: a reason, or the person's own pick.
    expect(named('fast', null)).toBe(true);
    expect(named('strong', null)).toBe(false);
    expect(named('strong', 'a schema migration')).toBe(true);
    expect(named('strong', null, true)).toBe(true);
    // Frontier: never on the parent's reason alone; the person's own request opens it.
    expect(named('frontier', 'the hardest part')).toBe(false);
    expect(named('frontier', null, true)).toBe(true);
  });
});
