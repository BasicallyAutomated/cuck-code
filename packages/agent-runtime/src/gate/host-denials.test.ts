/**
 * A tool host's "denied when asked" is worded by who said no (./host-denials.ts): the person's No is the person's, a
 * plan's refusal is the plan's (2026-11-26: a plan refusal of screenshot_page read "The person declined this").
 */
import { describe, expect, it } from 'vitest';
import { hostCall } from '../tools/shared/host-call.ts';
import type { AgentToolContext } from '../tools/types.ts';
import { noteHostDenial } from './host-denials.ts';

const contextOf = (sessionId: string): AgentToolContext =>
  ({
    session: { id: sessionId },
    signal: new AbortController().signal,
    ports: {
      toolHost: {
        call: () =>
          Promise.resolve({
            ok: false,
            error: {
              code: 'permission_denied',
              message: 'the action was refused when asked',
              details: { reason: 'user' },
            },
          }),
      },
    },
  }) as unknown as AgentToolContext;

describe('who refused a host ask', () => {
  it('a plan refusal says it was the plan, not the person', async () => {
    noteHostDenial('s-plan', 'browser.screenshot', { by: 'plan', why: 'the plan is not approved yet' });
    const answer = await hostCall(contextOf('s-plan'), 'browser.screenshot' as never, {} as never);
    expect(answer).toMatchObject({ ok: false, reason: 'refused_by_rule' });
    expect((answer as { message: string }).message).toContain('The open plan does not allow this');
    expect((answer as { message: string }).message).not.toContain('person declined');
  });

  it("the person's own No reads as the person's", async () => {
    noteHostDenial('s-person', 'cmd.run', { by: 'person', why: 'the person declined' });
    const answer = await hostCall(contextOf('s-person'), 'cmd.run' as never, {} as never);
    expect(answer).toMatchObject({ ok: false, reason: 'declined_by_person' });
    expect((answer as { message: string }).message).toContain('The person declined this');
  });

  it('a refusal is taken once: the next call of the same tool is not blamed on it', async () => {
    noteHostDenial('s-once', 'cmd.run', { by: 'mode', why: 'the plan mode does not allow this' });
    await hostCall(contextOf('s-once'), 'cmd.run' as never, {} as never);
    const again = await hostCall(contextOf('s-once'), 'cmd.run' as never, {} as never);
    expect(again).toMatchObject({ reason: 'declined_by_person' });
  });
});
