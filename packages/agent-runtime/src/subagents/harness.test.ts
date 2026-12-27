/**
 * `start_subagent`'s `harness` and the project's default worker model (./harness.ts; 2026-11-29), through a REAL
 * crew (createRuntime over fake ports): `cuck-code` with no model runs on the project's default worker model, named
 * as the project's on its card and in the answer, with no ladder call; with no default it is routed as before but
 * marked for this app's agent; `claude-code` records a Claude Code choice (a Claude Code model, or Claude Code's
 * defaults) and refuses another vendor's model or a project without a Claude account; omitted, a Claude Code crew's
 * worker gets no default (it runs as Claude Code, as before) while this app's agent's does; the parent's own entry
 * wins over the default; `list_models` marks the default. Each refusal a mutant would drop is checked by its words.
 *
 * Negative control: on the base before the change (c9299b47) all seven fail.
 */
import { catalogueOf, DEFAULT_LADDER } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';
import type { ModelEvent, ModelRequest } from '../ports.ts';
import { done } from '../testing/index.ts';
import { callTool, fixture, lastResult, say } from './fixture.test-support.ts';
import { createLadderRouting, LADDER_REVIEW_REASON, LADDER_ROUTER_REASON } from './ladder.ts';
import type { ClaudeSubagents, WorkerTools } from './tools.ts';
import { matchWorkerModel, type WorkerCatalogueModel } from './worker-match.ts';

const QWEN = 'openai/qwen3.8-27b';
const CATALOGUE: readonly WorkerCatalogueModel[] = [
  { modelId: QWEN, displayName: 'Qwen 3.8 27B (local)', tier: 'fast', reachable: true },
  { modelId: 'anthropic/claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5', tier: 'standard', reachable: true },
  { modelId: 'openai/gpt-5-mini', displayName: 'GPT-5 mini', tier: 'fast', reachable: false },
];

const workersWith = (defaultModel: string | null): WorkerTools => ({
  resolve: (asked) => Promise.resolve(matchWorkerModel(asked, CATALOGUE)),
  list: () => Promise.resolve(CATALOGUE),
  defaultModel: () => Promise.resolve(defaultModel),
});

const claude = (byDefault: boolean): ClaudeSubagents => ({
  account: 'Studiovfx',
  model: (asked) =>
    ['opus', 'sonnet', 'haiku', 'fable', 'opusplan'].includes(asked) || asked.startsWith('claude-') ? asked : null,
  ...(byDefault ? { byDefault: true } : {}),
});

/** A ladder whose router assigns every task: any use of it shows in `requests`. */
function ladderModel() {
  const requests: ModelRequest[] = [];
  return {
    requests,
    async *stream(request: ModelRequest) {
      requests.push(request);
      await Promise.resolve();
      const reply =
        request.tier?.reason === LADDER_ROUTER_REASON
          ? { entry: 'haiku-low', reason: 'small' }
          : request.tier?.reason === LADDER_REVIEW_REASON
            ? { verdict: 'pass', reason: 'checked' }
            : null;
      if (reply === null) throw new Error('unexpected ladder call');
      yield { type: 'text.delta', text: JSON.stringify(reply) } satisfies ModelEvent;
      yield done('end_turn', 'fast');
    },
  };
}

const BRIEF = 'Goal: notes/a.txt holds alpha. Check: cat notes/a.txt prints alpha.';

/** One root turn that starts one worker with `ask` and waits for it: the start's answer, the worker's calls. */
async function startOne(options: {
  readonly ask: Record<string, unknown>;
  readonly workers?: WorkerTools;
  readonly claude?: ClaudeSubagents;
}) {
  const ladder = ladderModel();
  const workerCalls: ModelRequest[] = [];
  let started: unknown = null;
  const f = await fixture({
    limit: null,
    ...(options.workers === undefined ? {} : { workers: options.workers }),
    ...(options.claude === undefined ? {} : { claude: options.claude }),
    ladder: createLadderRouting({
      config: { ladder: DEFAULT_LADDER, mode: 'on', catalogue: catalogueOf() },
      model: ladder,
    }),
    behaviour: (call, request, session) => {
      if (session.title !== 'root') {
        workerCalls.push(request);
        return say('wrote it');
      }
      if (call === 1) return callTool('start_subagent', { role: 'coder', title: 'w', task: BRIEF, ...options.ask });
      if (call === 2) {
        started = lastResult(request);
        const id = (started as { subagentId?: string }).subagentId;
        return id === undefined ? say('refused') : callTool('wait_for_subagent', { subagentId: id }, 'w1');
      }
      return say('done');
    },
  });
  await f.runRoot('go');
  const member = f.crew.snapshot().members[0];
  const spec = member === undefined ? null : ((await f.sessions.getSession(member.id))?.subagent ?? null);
  return { started, workerCalls, ladder, member, spec };
}

const messageOf = (value: unknown): string => {
  const message = (value as { readonly message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : JSON.stringify(value);
};

describe('harness: cuck-code runs on this app’s agent, on the project’s default worker model', () => {
  it('no model: the project’s default, said as the project’s, with no ladder call', async () => {
    const run = await startOne({ ask: { harness: 'cuck-code' }, workers: workersWith(QWEN), claude: claude(true) });
    expect(run.started).toMatchObject({ model: { id: QWEN, projectDefault: true } });
    expect(run.spec).toMatchObject({
      harness: 'cuck-code',
      worker: { modelId: QWEN, projectDefault: true },
      tier: null,
    });
    expect(run.workerCalls.map((request) => request.modelId)).toEqual([QWEN]);
    expect(run.member?.modelReason).toBe('Qwen 3.8 27B (local): the project’s default worker model');
    expect(run.ladder.requests).toHaveLength(0);
  });

  it('a named model wins over the default; no default: routed as before, still on this app’s agent', async () => {
    const named = await startOne({
      ask: { harness: 'cuck-code', model: 'sonnet 5.5', reason: 'a standard task' },
      workers: workersWith(QWEN),
      claude: claude(true),
    });
    expect(named.spec).toMatchObject({ harness: 'cuck-code', worker: { modelId: 'anthropic/claude-sonnet-5-5' } });
    expect(named.spec?.worker?.projectDefault).toBeUndefined();
    const none = await startOne({ ask: { harness: 'cuck-code' }, workers: workersWith(null), claude: claude(true) });
    expect(none.spec).toMatchObject({ harness: 'cuck-code' });
    expect(none.spec?.worker ?? null).toBeNull();
    expect(none.ladder.requests.some((request) => request.tier?.reason === LADDER_ROUTER_REASON)).toBe(true);
  });

  it('a default no account reaches is refused in words, never swapped for another model', async () => {
    const run = await startOne({
      ask: { harness: 'cuck-code' },
      workers: workersWith('gpt 5 mini'),
      claude: claude(false),
    });
    expect(messageOf(run.started)).toContain('the project’s default worker model cannot run here');
    expect(run.member).toBeUndefined();
  });
});

describe('harness: claude-code runs a Claude Code session', () => {
  it('records a Claude Code model, or Claude Code’s defaults, on the spec and the card', async () => {
    const sonnet = await startOne({ ask: { harness: 'claude-code', model: 'sonnet' }, claude: claude(false) });
    expect(sonnet.started).toMatchObject({ claudeCode: { model: 'sonnet', effort: null, account: 'Studiovfx' } });
    expect(sonnet.spec).toMatchObject({ harness: 'claude-code', claudeCode: { model: 'sonnet', effort: null } });
    expect(sonnet.member?.modelReason).toBe('Claude Code (sonnet, default effort): chosen by the parent');
    expect(sonnet.ladder.requests).toHaveLength(0);
    const bare = await startOne({ ask: { harness: 'claude-code' }, claude: claude(false) });
    expect(bare.spec).toMatchObject({ claudeCode: { model: null, effort: null } });
  });

  it('refuses another vendor’s model, a project without a Claude account, and the clashes', async () => {
    const qwen = await startOne({ ask: { harness: 'claude-code', model: 'qwen 3.8' }, claude: claude(false) });
    expect(messageOf(qwen.started)).toContain('harness claude-code runs Claude Code, which takes fable, opus');
    expect(qwen.member).toBeUndefined();
    const without = await startOne({ ask: { harness: 'claude-code' } });
    expect(messageOf(without.started)).toContain('no Claude account');
    const lane = await startOne({
      ask: { harness: 'claude-code', lane: { laneId: 'l', branch: 'b' } },
      claude: claude(false),
    });
    expect(messageOf(lane.started)).toContain('takes no lane');
    const mixed = await startOne({
      ask: { harness: 'cuck-code', claudeCode: { model: 'sonnet', effort: 'low' } },
      claude: claude(false),
    });
    expect(messageOf(mixed.started)).toContain('takes no claudeCode');
    const odd = await startOne({ ask: { harness: 'codex' }, claude: claude(false) });
    expect(messageOf(odd.started)).toContain('harness: cuck-code');
  });
});

describe('harness omitted: as before', () => {
  it('a Claude Code crew’s worker gets no default; this app’s agent’s does, unless the parent picks an entry', async () => {
    const claudeCrew = await startOne({ ask: {}, workers: workersWith(QWEN), claude: claude(true) });
    expect(claudeCrew.spec?.worker ?? null).toBeNull();
    expect(claudeCrew.spec?.harness ?? null).toBeNull();
    const agentCrew = await startOne({ ask: {}, workers: workersWith(QWEN), claude: claude(false) });
    expect(agentCrew.spec).toMatchObject({ worker: { modelId: QWEN, projectDefault: true } });
    expect(agentCrew.spec?.harness ?? null).toBeNull();
    const entry = await startOne({ ask: { entry: 'haiku-low' }, workers: workersWith(QWEN), claude: claude(false) });
    expect(entry.spec?.worker ?? null).toBeNull();
  });

  it('list_models marks the project’s default and names it in its note', async () => {
    const workers = workersWith(QWEN);
    let listed: unknown = null;
    const f = await fixture({
      limit: null,
      workers,
      behaviour: (call, request) => {
        if (call === 1) return callTool('list_models', {});
        listed = lastResult(request);
        return say('ok');
      },
    });
    await f.runRoot('which models');
    const { models, note } = listed as { readonly models: readonly string[]; readonly note: string };
    expect(models.find((line) => line.includes(QWEN))).toContain('the project’s default worker model');
    expect(models.filter((line) => line.includes('default worker model'))).toHaveLength(1);
    expect(note).toContain(`The project’s default worker model is ${QWEN}.`);
  });
});
