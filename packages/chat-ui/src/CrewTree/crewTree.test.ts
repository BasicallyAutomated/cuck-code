/** The crew as a tree (A2.7): tree order, depth, roll-ups, and a parent the list does not hold. */
import { describe, expect, it } from 'vitest';
import type { CrewMemberView } from '../adapters/session.ts';
import { crewCounts, crewRows } from './crewTree.ts';

const member = (id: string, parentId: string | null, status: CrewMemberView['status'] = 'working'): CrewMemberView => ({
  subagentId: id,
  parentId,
  role: 'coder',
  title: id,
  mode: 'ask',
  modelId: null,
  modelReason: null,
  status,
});

describe('crewRows', () => {
  it('lists each subagent followed by the ones it started, a level deeper, and rolls counts up', () => {
    const rows = crewRows([
      member('a', null),
      member('b', null),
      member('a1', 'a'),
      member('a1x', 'a1', 'waiting_on_you'),
      member('b1', 'b', 'done'),
    ]);
    expect(rows.map((row) => `${row.member.subagentId}@${String(row.depth)}`)).toEqual([
      'a@0',
      'a1@1',
      'a1x@2',
      'b@0',
      'b1@1',
    ]);
    expect(rows[0]).toMatchObject({ descendants: 2, waitingBelow: 1 });
    expect(rows[3]).toMatchObject({ descendants: 1, waitingBelow: 0 });
  });

  it('hangs a member whose parent is not in the list at the top, never dropping it', () => {
    expect(crewRows([member('x', 'gone')]).map((row) => row.depth)).toEqual([0]);
  });
});

describe('crewCounts', () => {
  it('counts what the bar says, and what holds a place', () => {
    const counts = crewCounts({
      members: [
        member('a', null),
        member('b', null, 'waiting_on_you'),
        member('c', null, 'waiting_for_machine'),
        member('d', null, 'done'),
        member('e', null, 'starting'),
      ],
      costUsd: 0.42,
      allowed: 6,
    });
    expect(counts).toEqual({
      total: 5,
      working: 1,
      waitingOnYou: 1,
      waitingForMachine: 1,
      starting: 1,
      finished: 1,
      active: 3,
    });
  });
});
