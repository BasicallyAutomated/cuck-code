/**
 * Missing-tool reports (A5.14; docs/design/DESIGN.md › Harness ideas 19): the tools agents needed and did not have,
 * as the admin screen reads them. One read endpoint: the organisation's gaps (most reported first) and the latest
 * weekly summary. Text is what an agent wrote, redacted on the way in and shown as data, never as an instruction.
 * Who may read: `members.manage` in the current organisation; with no organisation, a server admin.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface CapabilityGap {
  readonly id: Id;
  /** The tool or capability that was missing, as reported (redacted). */
  readonly wanted: string;
  /** What the agent could not do, and what it tried first (redacted). */
  readonly blockedBy: string;
  /** How many times it was reported, counting a person's repeats (their own repeats, not other people's: those are other rows). */
  readonly reports: number;
  readonly firstSeenAt: IsoTimestamp;
  readonly lastSeenAt: IsoTimestamp;
}

export interface CapabilityGapSummaryItem {
  readonly wanted: string;
  readonly reports: number;
}

/** One week's summary: counts taken from the rows seen in the seven days before `weekStart`. */
export interface CapabilityGapSummary {
  /** The Monday (UTC, `YYYY-MM-DD`) the summary was made. */
  readonly weekStart: string;
  readonly distinctGaps: number;
  /** Of those, first reported that week. */
  readonly newGaps: number;
  readonly people: number;
  readonly reports: number;
  /** The five most reported. */
  readonly top: readonly CapabilityGapSummaryItem[];
}

export interface CapabilityGapsReport {
  readonly gaps: readonly CapabilityGap[];
  /** Distinct people who reported any gap here. */
  readonly people: number;
  /** The latest weekly summary, or null before the first one. */
  readonly summary: CapabilityGapSummary | null;
}

// @gen:types

export const capabilityGapsApi = defineApi({
  endpoints: {
    getCapabilityGaps: endpoint.get('/v1/capability-gaps').returns<CapabilityGapsReport>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The missing-tool reports an admin may read, and the latest weekly summary. */
    getCapabilityGaps: (options?: RequestOptions) => request('getCapabilityGaps', {}, options),
    // @gen:client
  }),
});
