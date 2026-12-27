/**
 * A worker on its own lane (2026-12-11): where the host gives
 * workers lanes (`CrewOptions.lanes`), a worker started with a lane gets its own worktree from the host, runs on the
 * runtime the host gives it (whose tools work in that worktree), and its lane hears each round's end so it can merge
 * itself back. Without the port and without git, a lane is still refused, saying what to do instead.
 */
import { describe, expect, it } from 'vitest';
import type { AgentSession } from '../types.ts';
import { LANE_WITHOUT_GIT } from './crew.ts';
import { fixture, say, spec } from './fixture.test-support.ts';

describe('a worker on its own lane', () => {
  it('gets its worktree from the host, and its lane hears its round end', async () => {
    const opened: { session: string; parent: string }[] = [];
    const ended: string[] = [];
    const f = await fixture({
      behaviour: () => say('done'),
      limit: null,
      git: false,
      lanes: (runtime) => ({
        open: ({ session, parent }: { session: AgentSession; parent: AgentSession }) => {
          opened.push({ session: session.id, parent: parent.id });
          return Promise.resolve({
            runtime,
            worktree: { path: `/trees/session/${session.id}`, branch: `session/worker-${session.id}`, head: 'abc1234' },
          });
        },
        roundEnded: (session) => {
          ended.push(session.id);
        },
      }),
    });
    const lane = { laneId: 'lane-1', branch: 'agent/recovery' };
    const started = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ lane }) });
    const outcome = await started.outcome;
    expect(opened).toEqual([{ session: started.subagentId, parent: f.root.id }]);
    expect(outcome.worktree?.path).toBe(`/trees/session/${started.subagentId}`);
    expect(outcome.status).toBe('done');
    expect(ended).toEqual([started.subagentId]);
  });

  it('a worker with no lane never opens one', async () => {
    let opens = 0;
    const f = await fixture({
      behaviour: () => say('done'),
      limit: null,
      git: false,
      lanes: () => ({
        open: () => {
          opens += 1;
          return Promise.reject(new Error('not expected'));
        },
        roundEnded: () => undefined,
      }),
    });
    const outcome = await (await f.crew.start({ parentSessionId: f.root.id, spec: spec() })).outcome;
    expect(opens).toBe(0);
    expect(outcome.worktree).toBeNull();
  });

  it('is refused, saying what to do, with neither lanes nor git', async () => {
    const f = await fixture({ behaviour: () => say('ok'), limit: null, git: false });
    const lane = { laneId: 'lane-1', branch: 'agent/recovery' };
    await expect(f.crew.start({ parentSessionId: f.root.id, spec: spec({ lane }) })).rejects.toThrow(LANE_WITHOUT_GIT);
  });
});
