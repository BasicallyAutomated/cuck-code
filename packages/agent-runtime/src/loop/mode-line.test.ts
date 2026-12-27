/** The turn's context names the session's permission mode and what it allows, so the agent stops guessing its tools. */
import { describe, expect, it } from 'vitest';
import { familyFor } from '../profiles/families.ts';
import { buildStartingContext } from './context.ts';

describe('the permission mode line', () => {
  it('goes with the turn, never into the cached system prompt', () => {
    const built = buildStartingContext({
      memoryBlock: null,
      modeLine: 'Current permission mode: plan. Plan reads and plans; it changes nothing except the plan.',
      sections: [],
      family: familyFor(null),
      summary: null,
      tools: [],
    });
    expect(built.turnContext).toContain('Current permission mode: plan.');
    expect(built.system).not.toContain('permission mode');
    expect(built.context.items.some((item) => item.kind === 'mode')).toBe(true);
  });
});
