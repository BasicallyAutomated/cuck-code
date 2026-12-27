/**
 * A crew's lifetime is the session's, not the reply's (backlog killed-background-work, turn-end-kills-background-work,
 * background-work-lost-on-turn-end): a reply ending stops none of its workers; a later reply reaches them (waits for,
 * follows up or asks after them) and the crew bar lists them beside its own; the reply's held resources close once the
 * last of them ended; closing the session stops them. And no session reaches another tree's workers. Before: the
 * reply's end stopped every running worker ('parent_stopped') and a later reply could not find them.
 */
import { describe, expect, it } from 'vitest';
import type { AgentSession, SubagentSpec } from '@cuckcode/agent-runtime';
import type { Crew, CrewMember, CrewState, StopCause } from '@cuckcode/agent-runtime/subagents';
import { newMember } from '../../../packages/agent-runtime/src/subagents/member.ts';
import type { AppServices } from '../../core/module.ts';
import { SessionCrews } from './crew.ts';

const session = (id: string): AgentSession => ({ id, mode: 'auto' }) as unknown as AgentSession;
const spec = (title: string): SubagentSpec => ({
  role: 'coder',
  title,
  task: title,
  mode: 'auto',
  budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
  lane: null,
  tier: null,
});

/** A crew whose members end when the test says so (or when stopped). */
function fakeCrew(rootId: string, ids: readonly string[]) {
  const members = new Map<string, CrewMember>(
    ids.map((id) => [
      id,
      {
        ...newMember(session(id), spec(id), { rootSessionId: rootId, parentId: null, depth: 1 }, 0),
        ownCostUsd: 0,
        costUsd: 0,
        unpricedCalls: 0,
        queuePosition: null,
        tokens: { input: 0, output: 0 },
      },
    ]),
  );
  let listener: ((state: CrewState) => void) | null = null;
  const stopped: [string, StopCause | undefined][] = [];
  let disposed = false;
  const state = (): CrewState =>
    ({ rootSessionId: rootId, members: [...members.values()], limit: 6, workerSpend: null }) as unknown as CrewState;
  const end = (id: string, status: CrewMember['status'] = 'done'): void => {
    const member = members.get(id);
    if (member === undefined) return;
    members.set(id, { ...member, status, endedAt: 1 });
    listener?.(state());
  };
  const crew = {
    has: (id: string) => id === rootId || members.has(id),
    snapshot: state,
    subscribe(next: (state: CrewState) => void) {
      listener = next;
      next(state());
      return () => {
        listener = null;
      };
    },
    stop(id: string, cause?: StopCause) {
      stopped.push([id, cause]);
      end(id, 'stopped');
    },
    dispose() {
      disposed = true;
    },
    // Every outcome was read by a wait: nothing reports back here (./crew-report-back.test.ts covers that).
    collected: () => true,
  } as unknown as Crew;
  return { crew, end, stopped, disposed: () => disposed };
}

const services = {
  hooks: { publishRealtime: () => Promise.resolve() },
  log: { warn: () => undefined },
} as unknown as AppServices;
const owner = { userId: 'u', orgId: null };

describe('a session’s crews outlive their replies', () => {
  it('keeps a reply’s workers running after it ends, reachable from the next reply, until they end', async () => {
    const crews = new SessionCrews(services);
    const first = fakeCrew('root', ['w1', 'w2']);
    crews.attach(session('root'), owner, first.crew);
    first.end('w2');

    let released = false;
    void crews.detach('root').then(() => {
      released = true;
    });
    // The reply ended: nothing was stopped, and the worker still running is still the session's.
    expect(first.stopped).toEqual([]);
    expect(crews.crewOf('root', 'w1')).toBe(first.crew);

    // The next reply has its own crew; the earlier one's worker is reached by its id, and listed beside the new ones.
    const second = fakeCrew('root', ['w3']);
    crews.attach(session('root'), owner, second.crew);
    expect(crews.crewOf('root')).toBe(second.crew);
    expect(crews.crewOf('root', 'w1')).toBe(first.crew);
    expect(crews.crewOf('root', 'w3')).toBe(second.crew);
    expect((await crews.list(owner, 'root')).data.map((node) => node.subagentId)).toEqual(['w1', 'w2', 'w3']);
    // A worker of the earlier reply starts its own subagents in its own crew.
    expect(crews.crewOf('w1')).toBe(first.crew);

    // Its last worker ends: the crew is let go, and what the reply held for it closes.
    expect(released).toBe(false);
    first.end('w1');
    await Promise.resolve();
    expect(released).toBe(true);
    expect(first.disposed()).toBe(true);
    expect(crews.crewOf('root', 'w1')).toBeNull();
  });

  it('never reaches another tree’s workers', () => {
    const crews = new SessionCrews(services);
    const mine = fakeCrew('root', ['w1']);
    const theirs = fakeCrew('other', ['x1']);
    crews.attach(session('root'), owner, mine.crew);
    crews.attach(session('other'), { userId: 'v', orgId: null }, theirs.crew);
    void crews.detach('other');
    expect(crews.crewOf('root', 'x1')).toBeNull();
    expect(crews.crewOf('other', 'w1')).toBeNull();
    expect(crews.act(owner, 'root', 'x1', 'stop')).toBeNull();
    expect(theirs.stopped).toEqual([]);
  });

  it('stops the workers still running when the session is closed or deleted', () => {
    const crews = new SessionCrews(services);
    const first = fakeCrew('root', ['w1', 'w2']);
    crews.attach(session('root'), owner, first.crew);
    void crews.detach('root');
    first.end('w2');
    crews.stopSession('root');
    expect(first.stopped).toEqual([['w1', 'parent_stopped']]);
    expect(first.disposed()).toBe(true);
  });

  it('says at the reply’s end that its running workers go on', () => {
    const crews = new SessionCrews(services);
    const first = fakeCrew('root', ['w1']);
    crews.attach(session('root'), owner, first.crew);
    expect(crews.endingNote('root')).toContain('goes on in the background');
  });
});
