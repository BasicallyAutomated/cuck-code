/**
 * A2.33's runtime half: a crew card's model line comes from A2.32's routing record (`routeSubagent`), the same record
 * that sets the tier its model calls ask for.
 *  - the router decides from the role (explorer → fast: explore, coder → standard: feature), the paths (a hot path →
 *    strong) and a parent's request (higher with its reason; Frontier without a way in is refused, and said so);
 *  - through the real crew, each card's `modelReason` is the record's reason and each model call asks for the
 *    record's tier;
 *  - negative control: without `explainModel` a card whose parent named no tier has no reason at all (the router is
 *    what feeds it), and the calls ask for no tier.
 */
import { describe, expect, it } from 'vitest';
import type { ModelRequest } from '../ports.ts';
import { callTool, fixture, say, spec, type Behaviour } from './fixture.test-support.ts';
import { explainSubagentModel, routeSubagent } from './routing.ts';

describe('routeSubagent (A2.32 → A2.33)', () => {
  it('routes by role, paths and the parent’s request', () => {
    expect(routeSubagent(spec({ role: 'explorer' })).reason).toBe('fast: explore');
    expect(routeSubagent(spec({ role: 'explorer' })).tier).toBe('fast');
    expect(routeSubagent(spec({ role: 'coder' }), { paths: ['src/a.ts', 'src/b.ts'] }).reason).toBe(
      'standard: feature in 2 files',
    );
    const hot = routeSubagent(spec({ role: 'coder' }), {
      paths: ['server/core/db/x.ts'],
      hotPaths: ['server/core/db/**'],
    });
    expect(hot.tier).toBe('strong');
    expect(hot.reason).toContain('server/core/db/x.ts');
    // Higher than the router's: taken with the parent's written reason, which the card shows.
    const asked = routeSubagent(spec({ role: 'explorer', tier: { tier: 'standard', reason: 'contained change' } }));
    expect(asked.tier).toBe('standard');
    expect(asked.reason).toBe('standard: contained change');
    expect(asked.request).toEqual({ tier: 'standard', reason: 'standard: contained change' });
    // Frontier without one of its three ways in: refused, run at the router's tier, and the card says both.
    const refused = routeSubagent(spec({ role: 'explorer', tier: { tier: 'frontier', reason: 'just because' } }));
    expect(refused.tier).toBe('fast');
    expect(refused.reason).toMatch(/^fast: explore \(frontier has three ways in/);
    expect(
      routeSubagent(spec({ tier: { tier: 'frontier', reason: 'plan' } }), { frontierEntry: 'large-plan' }).tier,
    ).toBe('frontier');
  });

  /** Root starts an explorer and a coder (no tier named); each says one thing. */
  const behaviour: Behaviour = (call, _request, session) => {
    if (session.title === 'root') {
      if (call === 1) return callTool('start_subagent', { role: 'explorer', title: 'Look', task: 'look' }, 'a');
      if (call === 2) return callTool('start_subagent', { role: 'coder', title: 'Write', task: 'write' }, 'b');
      return say('started');
    }
    return say(`${session.title} done`);
  };

  async function run(withRouter: boolean) {
    const requests: ModelRequest[] = [];
    const f = await fixture({
      behaviour: (call, request, session) => {
        requests.push(request);
        return behaviour(call, request, session);
      },
      limit: null,
      ...(withRouter
        ? {
            explainModel: (subagent) => explainSubagentModel(subagent),
            tier: (session) => (session.subagent === null ? null : routeSubagent(session.subagent).request),
          }
        : {}),
    });
    await f.runRoot('go');
    await expect.poll(() => f.crew.snapshot().members.every((member) => member.endedAt !== null)).toBe(true);
    const card = (title: string) => f.crew.snapshot().members.find((member) => member.title === title);
    const tiers = requests
      .filter((request) => request.ledger.kind === 'subagent')
      .map((request) => request.tier?.tier ?? null);
    return { card, tiers };
  }

  it('through the crew: each card’s reason and each call’s tier come from the routing record', async () => {
    const { card, tiers } = await run(true);
    expect(card('Look')?.modelReason).toBe('fast: explore');
    expect(card('Write')?.modelReason).toBe('standard: feature');
    expect(card('Look')?.modelId).toBe('test-model');
    expect([...tiers].sort()).toEqual(['fast', 'standard']);
  });

  it('negative control: without the router the card has no reason and the calls name no tier', async () => {
    const { card, tiers } = await run(false);
    expect(card('Look')?.modelReason).toBeNull();
    expect(card('Write')?.modelReason).toBeNull();
    expect(tiers).toEqual([null, null]);
  });
});
