/**
 * The crew as a tree (A2.7, § Subagents you can see › Nesting as a tree): rows in reading order — each subagent
 * followed by the ones it started, indented one level deeper — with counts that roll up to the top. Pure: the bar,
 * the panel and the timeline all read it, so they never disagree about who is where.
 */
import type { CrewMemberView, CrewSnapshot } from '../adapters/session.ts';
import type { SubagentStatus } from '../types.ts';

export interface CrewRow {
  readonly member: CrewMemberView;
  /** 0 for a subagent the session's own agent started. */
  readonly depth: number;
  /** Every subagent below it, at any depth. */
  readonly descendants: number;
  /** Below it and waiting on the person (rolled up, so a collapsed branch still says it needs you). */
  readonly waitingBelow: number;
}

/** What the crew bar counts. */
export interface CrewCounts {
  readonly total: number;
  readonly working: number;
  readonly waitingOnYou: number;
  readonly waitingForMachine: number;
  readonly starting: number;
  readonly finished: number;
  /** Holding a crew place: working, waiting on the person, or waiting for a machine (what "4 of 6 allowed" counts). */
  readonly active: number;
}

const ACTIVE: ReadonlySet<SubagentStatus> = new Set(['working', 'waiting_on_you', 'waiting_for_machine']);
const FINISHED: ReadonlySet<SubagentStatus> = new Set(['done', 'failed', 'stopped']);

/** Tree order, depth first, each level in the order its members were listed (the start order). */
export function crewRows(members: readonly CrewMemberView[]): readonly CrewRow[] {
  const known = new Set(members.map((member) => member.subagentId));
  const children = new Map<string | null, CrewMemberView[]>();
  for (const member of members) {
    // A parent the list does not hold (trimmed, or not yet seen) hangs the member at the top, never drops it.
    const parent = member.parentId !== null && known.has(member.parentId) ? member.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(member);
    children.set(parent, list);
  }
  const rows: CrewRow[] = [];
  const seen = new Set<string>();
  const visit = (member: CrewMemberView, depth: number): { descendants: number; waiting: number } => {
    if (seen.has(member.subagentId)) return { descendants: 0, waiting: 0 };
    seen.add(member.subagentId);
    const index = rows.length;
    rows.push({ member, depth, descendants: 0, waitingBelow: 0 });
    let descendants = 0;
    let waiting = 0;
    for (const child of children.get(member.subagentId) ?? []) {
      const below = visit(child, depth + 1);
      descendants += 1 + below.descendants;
      waiting += (child.status === 'waiting_on_you' ? 1 : 0) + below.waiting;
    }
    rows[index] = { member, depth, descendants, waitingBelow: waiting };
    return { descendants, waiting };
  };
  for (const top of children.get(null) ?? []) visit(top, 0);
  return rows;
}

export function crewCounts(snapshot: CrewSnapshot): CrewCounts {
  let working = 0;
  let waitingOnYou = 0;
  let waitingForMachine = 0;
  let starting = 0;
  let finished = 0;
  let active = 0;
  for (const { status } of snapshot.members) {
    if (status === 'working') working += 1;
    else if (status === 'waiting_on_you') waitingOnYou += 1;
    else if (status === 'waiting_for_machine') waitingForMachine += 1;
    else if (status === 'starting') starting += 1;
    if (FINISHED.has(status)) finished += 1;
    if (ACTIVE.has(status)) active += 1;
  }
  return { total: snapshot.members.length, working, waitingOnYou, waitingForMachine, starting, finished, active };
}

/** The members that ask for the person first: waiting on you, then the rest in tree order. */
export function needsYouFirst(rows: readonly CrewRow[]): readonly CrewRow[] {
  return [
    ...rows.filter((row) => row.member.status === 'waiting_on_you'),
    ...rows.filter((row) => row.member.status !== 'waiting_on_you'),
  ];
}
