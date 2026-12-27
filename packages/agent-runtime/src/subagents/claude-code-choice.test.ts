/**
 * Claude Code subagents by the parent's choice (2026-11-28),
 * through a REAL crew: `start_subagent` with `claudeCode` records the parent's model and effort on the subagent's spec
 * (the host runs it on Claude Code from that, server/features/sessions/crew-on-claude-code.ts), its card names them,
 * the ladder never routes or climbs it, and the parent can follow it up. Around it, each refusal a mutant would drop:
 * no Claude account offers no `claudeCode` at all, a model Claude Code does not take, a missing effort, and a
 * `claudeCode` beside a named model or a lane.
 */
import { catalogueOf, DEFAULT_LADDER } from '@cuckcode/model-routing';
import { describe, expect, it } from 'vitest';
import type { ModelEvent, ModelRequest } from '../ports.ts';
import { done } from '../testing/index.ts';
import { callTool, fixture, lastResult, say } from './fixture.test-support.ts';
import { createLadderRouting, LADDER_REVIEW_REASON, LADDER_ROUTER_REASON } from './ladder.ts';
import type { ClaudeSubagents } from './tools.ts';

/** The host's Claude account, as the server builds it: Claude Code's aliases and `claude-…` ids, nothing else. */
const claude: ClaudeSubagents = {
  account: 'Studiovfx',
  model: (asked) => (['opus', 'sonnet', 'haiku'].includes(asked) || /^claude-[\w.-]+$/.test(asked) ? asked : null),
};

/** A ladder whose router would assign every task and whose review would fail it: any use of it shows. */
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
            ? { verdict: 'fail', reason: 'checked' }
            : null;
      if (reply === null) throw new Error('unexpected ladder call');
      yield { type: 'text.delta', text: JSON.stringify(reply) } satisfies ModelEvent;
      yield done('end_turn', 'fast');
    },
  };
}

const startSchemaOf = (request: ModelRequest): Record<string, unknown> | null => {
  const tool = request.tools.find((candidate) => candidate.name === 'start_subagent');
  return (tool?.inputSchema as { readonly properties?: Record<string, unknown> } | undefined)?.properties ?? null;
};

const BRIEF = 'Goal: notes/a.txt holds the word alpha. Check: cat notes/a.txt prints alpha.';

describe('Claude Code subagents: the parent picks them, their model and their effort', () => {
  it('records the pick on the spec and the card, keeps the ladder off it, and lets the parent follow it up', async () => {
    const ladder = ladderModel();
    const root: { request: ModelRequest; result: unknown }[] = [];
    let id = '';
    const f = await fixture({
      limit: null,
      claude,
      ladder: createLadderRouting({
        config: { ladder: DEFAULT_LADDER, mode: 'on', catalogue: catalogueOf() },
        model: ladder,
      }),
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return say(call === 1 ? 'wrote it' : 'fixed the newline');
        root.push({ request, result: lastResult(request) });
        if (call === 1)
          return callTool('start_subagent', {
            role: 'coder',
            title: 'write a',
            task: BRIEF,
            claudeCode: { model: 'sonnet', effort: 'medium' },
          });
        if (call === 2) {
          id = (lastResult(request) as { subagentId: string }).subagentId;
          return callTool('wait_for_subagent', { subagentId: id }, 'w1');
        }
        if (call === 3)
          return callTool('message_subagent', { subagentId: id, message: 'It has no trailing newline: add one.' });
        if (call === 4) return callTool('wait_for_subagent', { subagentId: id }, 'w2');
        return say('checked: notes/a.txt is alpha with a newline');
      },
    });
    const turn = await f.runRoot('have a Claude Code subagent write notes/a.txt');
    expect(turn.status).toBe('done');

    // Offered with its account named, and answered with what it will run.
    const offered = startSchemaOf(root[0]?.request as ModelRequest);
    expect(JSON.stringify(offered?.['claudeCode'])).toContain('Studiovfx');
    expect(root[1]?.result).toMatchObject({
      claudeCode: { model: 'sonnet', effort: 'medium', account: 'Studiovfx' },
    });
    // The spec carries the pick (the host reads it to start `claude --model sonnet --effort medium`), with the brief.
    const child = await f.sessions.getSession(id);
    expect(child?.subagent).toMatchObject({
      claudeCode: { model: 'sonnet', effort: 'medium' },
      task: BRIEF,
      tier: null,
    });
    // Its card says what runs it, and it took a follow-up in the same session (round 2).
    expect(f.crew.snapshot().members[0]).toMatchObject({
      modelReason: 'Claude Code (sonnet, medium effort): chosen by the parent',
      rounds: 2,
      status: 'done',
    });
    expect(root[3]?.result).toEqual({ subagentId: id, round: 2 });
    // The ladder never assigned, reviewed or climbed it.
    expect(ladder.requests).toHaveLength(0);
  });

  it('is not offered without a Claude account, and refuses a model Claude Code does not take', async () => {
    const seen: { request: ModelRequest; result: unknown }[] = [];
    const without = await fixture({
      limit: null,
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return say('ran');
        seen.push({ request, result: lastResult(request) });
        if (call === 1)
          return callTool('start_subagent', {
            role: 'coder',
            title: 'x',
            task: BRIEF,
            claudeCode: { model: 'sonnet', effort: 'low' },
          });
        return say('ok');
      },
    });
    await without.runRoot('go');
    expect(startSchemaOf(seen[0]?.request as ModelRequest)?.['claudeCode']).toBeUndefined();
    expect(JSON.stringify(seen[1]?.result)).toContain('no Claude account');
    expect(without.crew.snapshot().members).toHaveLength(0);

    const refusals: unknown[] = [];
    const asks = [
      { claudeCode: { model: 'gpt-5', effort: 'low' } },
      { claudeCode: { model: 'sonnet' } },
      { claudeCode: { model: 'sonnet', effort: 'low' }, model: 'qwen 3.8' },
      { claudeCode: { model: 'sonnet', effort: 'low' }, lane: { laneId: 'l1', branch: 'b' } },
    ];
    const withAccount = await fixture({
      limit: null,
      claude,
      behaviour: (call, request, session) => {
        if (session.title !== 'root') return say('ran');
        if (call > 1) refusals.push(lastResult(request));
        const ask = asks[call - 1];
        return ask === undefined
          ? say('done')
          : callTool('start_subagent', { role: 'coder', title: 'x', task: BRIEF, ...ask }, `c${String(call)}`);
      },
    });
    await withAccount.runRoot('go');
    expect(JSON.stringify(refusals[0])).toContain('Claude Code takes opus, sonnet, haiku');
    expect(JSON.stringify(refusals[1])).toContain('claudeCode.effort');
    expect(JSON.stringify(refusals[2])).toContain('takes no model');
    expect(JSON.stringify(refusals[3])).toContain('takes no lane');
    expect(withAccount.crew.snapshot().members).toHaveLength(0);
  });
});
