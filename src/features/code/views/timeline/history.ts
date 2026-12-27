/**
 * A crew's history over time (A2b.11; DESIGN § Subagents you can see › Timeline view): each subagent's states as
 * segments on one clock, folded from the crew lists as they arrive (`listCodeSubagents`, then each `code.crew`
 * event). A subagent's first observed state covers it from its `startedAt`; each later change starts a new segment
 * at the moment it was seen; its `endedAt` closes the last one and adds its end (done, failed or stopped). Pure, so
 * the swimlanes are the same wherever they are drawn.
 */
import type { SubagentNode, SubagentStatus } from '../../../../api/contract/index.ts';

export type SegmentState = 'running' | 'waiting' | 'done' | 'failed' | 'stopped';

export interface Segment {
  readonly state: SegmentState;
  readonly from: number;
  /** Null while it lasts. */
  readonly to: number | null;
}

export type CrewHistory = ReadonlyMap<string, readonly Segment[]>;

export type TimelineMember = Pick<
  SubagentNode,
  'subagentId' | 'parentId' | 'title' | 'role' | 'status' | 'startedAt' | 'endedAt'
>;

export function stateOf(status: SubagentStatus): SegmentState {
  if (status === 'waiting_on_you' || status === 'waiting_for_machine') return 'waiting';
  if (status === 'done' || status === 'failed' || status === 'stopped') return status;
  return 'running';
}

const TERMINAL: ReadonlySet<SegmentState> = new Set(['done', 'failed', 'stopped']);

/** `history` with the crew as it is at `at` folded in. */
export function observe(history: CrewHistory, members: readonly TimelineMember[], at: number): CrewHistory {
  const next = new Map(history);
  for (const member of members) {
    const state = stateOf(member.status);
    const started = Date.parse(member.startedAt);
    const ended = member.endedAt === null ? null : Date.parse(member.endedAt);
    const segments = [...(next.get(member.subagentId) ?? [])];
    const last = segments.at(-1);
    if (last === undefined) {
      if (TERMINAL.has(state)) {
        const end = ended ?? at;
        segments.push({ state: 'running', from: started, to: end }, { state, from: end, to: end });
      } else segments.push({ state, from: started, to: null });
    } else if (last.to === null && last.state !== state) {
      const when = TERMINAL.has(state) ? (ended ?? at) : at;
      segments[segments.length - 1] = { ...last, to: Math.max(last.from, when) };
      segments.push({
        state,
        from: Math.max(last.from, when),
        to: TERMINAL.has(state) ? Math.max(last.from, when) : null,
      });
    }
    next.set(member.subagentId, segments);
  }
  return next;
}

export interface TimelineRow {
  readonly member: TimelineMember;
  readonly depth: number;
}

/** The crew as a tree, top-level subagents first, each followed by the ones it started (indented). */
export function treeRows(members: readonly TimelineMember[]): TimelineRow[] {
  const children = new Map<string | null, TimelineMember[]>();
  const known = new Set(members.map((member) => member.subagentId));
  for (const member of members) {
    const parent = member.parentId !== null && known.has(member.parentId) ? member.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), member]);
  }
  const rows: TimelineRow[] = [];
  const walk = (parent: string | null, depth: number): void => {
    for (const member of (children.get(parent) ?? []).sort(
      (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt),
    )) {
      rows.push({ member, depth });
      walk(member.subagentId, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

/** The clock the swimlanes share: the first start to the last end (or now). */
export function span(history: CrewHistory, now: number): { readonly start: number; readonly end: number } {
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  for (const segments of history.values()) {
    for (const segment of segments) {
      start = Math.min(start, segment.from);
      end = Math.max(end, segment.to ?? now);
    }
  }
  if (!Number.isFinite(start)) return { start: now, end: now + 1 };
  return { start, end: Math.max(end, start + 1) };
}

/** The most subagents running at one moment (where parallel work overlapped). */
export function peakRunning(history: CrewHistory, now: number): number {
  const edges: [number, number][] = [];
  for (const segments of history.values()) {
    for (const segment of segments) {
      if (segment.state !== 'running') continue;
      edges.push([segment.from, 1], [segment.to ?? now, -1]);
    }
  }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let current = 0;
  let peak = 0;
  for (const [, delta] of edges) {
    current += delta;
    peak = Math.max(peak, current);
  }
  return peak;
}

/** Elapsed time as `m:ss` (or `h:mm:ss`), locale-free. */
export function elapsed(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${String(minutes)}:${seconds}`;
}
