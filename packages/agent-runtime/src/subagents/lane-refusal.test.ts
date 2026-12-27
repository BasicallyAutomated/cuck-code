/**
 * A worker asked for with a lane where this app gives workers no worktrees (the server's crews have no git service):
 * the refusal says what to do instead, so the parent does not improvise. 2026-12-11: Long Research's lane was refused with only, so it made a worktree outside
 * the project by hand and told Qwen to work there, where Qwen's file tools cannot write; Qwen spent 90 minutes reading
 * files through shell commands and produced two drafts.
 */
import { describe, expect, it } from 'vitest';
import { fixture, say, spec } from './fixture.test-support.ts';
import { LANE_WITHOUT_GIT } from './crew.ts';

describe('a lane where workers get no worktree', () => {
  it('is refused with what to do instead: the chat’s own lane, never a hand-made worktree', async () => {
    const f = await fixture({ behaviour: () => say('ok'), limit: null, git: false });
    const lane = { laneId: 'lane-1', branch: 'agent/recovery' };
    await expect(f.crew.start({ parentSessionId: f.root.id, spec: spec({ lane }) })).rejects.toThrow(LANE_WITHOUT_GIT);
    expect(LANE_WITHOUT_GIT).toMatch(/git service/);
    expect(LANE_WITHOUT_GIT).toMatch(/Work in its own lane/);
    expect(LANE_WITHOUT_GIT).toMatch(/outside the project/);
  });
});
