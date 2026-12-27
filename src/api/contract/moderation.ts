/**
 * Trust and safety (capability group `moderation`; the reason registry in config/moderation.ts): reports, blocks
 * and mutes (any signed-in user), and the moderation queue (permission `moderation.review`, the Admin tab).
 *
 * THE SERVER DECIDES AND ENFORCES. A block stops the blocked person's messages, direct conversations and
 * notifications reaching the user on the server; the client also collapses what is already on screen. A mute only
 * stops notifications (the server creates none for a muted conversation or person). A moderation action is applied
 * by the server and recorded in the organisation's audit log (`moderation.*` audit actions). Text fields are data,
 * rendered as-is. Backend checklist: docs/recipes/moderation-and-safety.md.
 */
import type { CaseSeverity, ReportTargetKind } from '../../../config/moderation.ts';
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type { CaseSeverity, ReportTargetKind } from '../../../config/moderation.ts';

/** What a report is about. */
export interface ReportTarget {
  readonly kind: ReportTargetKind;
  readonly id: Id;
  /** A message's conversation: the server reads the messages around it for the moderators. */
  readonly conversationId?: Id;
}

/**
 * Report something (any signed-in user). `reason` is a reason id of the registry (config/moderation.ts ›
 * REPORT_REASONS; the server keeps the same list and answers `validation` for another, or for a reason that does not
 * apply to the target kind). `details` may be empty unless the reason requires them (`other`). `alsoBlock` blocks the
 * person too: the target itself, or the author of a reported message (the server ignores it for other targets).
 * Reporting the same target twice updates the first report.
 */
export interface CreateReportRequest {
  readonly target: ReportTarget;
  readonly reason: string;
  /** At most REPORT_DETAILS_MAX characters. */
  readonly details: string;
  readonly alsoBlock: boolean;
}

/** Where a report stands, as its reporter sees it. */
export type ReportStatus = 'received' | 'reviewing' | 'actioned' | 'dismissed';

/** What the moderators did, told to the reporter once a report is closed. */
export type ReportOutcome = 'contentRemoved' | 'warned' | 'suspended' | 'banned' | 'noViolation';

/** A report the user made (they only ever see their own). */
export interface Report {
  readonly id: Id;
  readonly target: ReportTarget;
  /** What it was about when reported, in a few words: a name, the start of a message, a title. */
  readonly targetLabel: string;
  readonly reason: string;
  readonly details: string;
  readonly status: ReportStatus;
  /** Null until the report is closed. */
  readonly outcome: ReportOutcome | null;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

/** A page of the user's reports, ascending by (createdAt, id): no cursor = the newest. */
export type ListMyReportsQuery = PageQuery;

/** Someone the user blocked. */
export interface BlockedPerson {
  readonly personId: Id;
  readonly displayName: string;
  /** Remote image URL, loaded through the media proxy; null = show initials. */
  readonly avatarUrl: string | null;
  readonly blockedAt: IsoTimestamp;
}

/** Everyone the user blocked, most recent first (a short list: no paging). */
export interface BlockedPeople {
  readonly blocks: readonly BlockedPerson[];
}

/** Block a person: their messages, direct conversations and notifications stop reaching the user. */
export interface BlockPersonRequest {
  readonly personId: Id;
}

/** A conversation (a direct, group or channel one, or an assistant chat) or a person. */
export type MuteTargetKind = 'conversation' | 'person';

export interface MuteTarget {
  readonly kind: MuteTargetKind;
  readonly id: Id;
}

/** Something the user muted: no notifications from it (it still lists and its messages show). */
export interface Mute {
  readonly id: Id;
  readonly target: MuteTarget;
  /** Its name when muted (a conversation's title, a person's name). */
  readonly label: string;
  readonly createdAt: IsoTimestamp;
  /** Null: until the user unmutes it. */
  readonly until: IsoTimestamp | null;
}

export interface Mutes {
  readonly mutes: readonly Mute[];
}

/** Muting a target that is muted already answers the existing mute (with the new `until`). */
export interface CreateMuteRequest {
  readonly target: MuteTarget;
  readonly until: IsoTimestamp | null;
}

/** `open` until a moderator acts; `escalated` waits for a senior review; `actioned` and `dismissed` are closed. */
export type CaseStatus = 'open' | 'escalated' | 'actioned' | 'dismissed';

/** What a moderator can do to a case (the server applies it to the target and the person). */
export type ModerationActionKind = 'dismiss' | 'removeContent' | 'warn' | 'suspend' | 'ban' | 'escalate';

/** A person as the queue shows them. */
export interface CasePerson {
  readonly id: Id;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

/** How many of a case's reports gave one reason. */
export interface CaseReasonCount {
  readonly reason: string;
  readonly count: number;
}

/**
 * One case of the moderation queue (permission `moderation.review`): every report about one target, grouped by the
 * server. Severity starts at the most severe reason's (REPORT_REASONS) and the server may raise it.
 */
export interface ModerationCase {
  readonly id: Id;
  readonly target: ReportTarget;
  readonly targetLabel: string;
  /** The person it is about: the target itself, or the author of the content. Null when unknown (deleted). */
  readonly subject: CasePerson | null;
  /** Most reported first. */
  readonly reasons: readonly CaseReasonCount[];
  readonly severity: CaseSeverity;
  readonly status: CaseStatus;
  readonly reportCount: number;
  readonly firstReportedAt: IsoTimestamp;
  readonly lastReportedAt: IsoTimestamp;
  /** When a moderator should have reviewed it (REVIEW_DEADLINE_HOURS after the first report, by severity). */
  readonly dueAt: IsoTimestamp;
  /** The reported text (a message's start, a profile's bio); empty when there is none (a file). */
  readonly excerpt: string;
}

/** Filters of the queue (all optional). */
export interface ModerationCaseFilters {
  readonly status?: CaseStatus;
  readonly reason?: string;
  readonly severity?: CaseSeverity;
}

/** A page of cases, ascending by (firstReportedAt, id) like every collection: no cursor = the newest. */
export interface ListModerationCasesQuery extends PageQuery, ModerationCaseFilters {}

/** One report of a case, as moderators see it (the reporter's identity is never shown to the reported person). */
export interface CaseReport {
  readonly id: Id;
  readonly reporter: CasePerson;
  readonly reason: string;
  readonly details: string;
  readonly createdAt: IsoTimestamp;
}

/** A message around a reported one (oldest first); `reported` marks the reported message itself. */
export interface CaseContextMessage {
  readonly id: Id;
  readonly author: CasePerson;
  readonly text: string;
  readonly createdAt: IsoTimestamp;
  readonly reported: boolean;
}

/** What happened before: an earlier case about the same person, and what was done about it. */
export interface CaseHistoryEntry {
  readonly id: Id;
  readonly at: IsoTimestamp;
  readonly caseId: Id;
  /** The earlier case's top reason. */
  readonly reason: string;
  /** What was done, or null while it is still open. */
  readonly action: ModerationActionKind | null;
}

/** How a reporter has reported before: how many reports, how many led to an action (a sign of good faith). */
export interface ReporterRecord {
  readonly reporter: CasePerson;
  readonly reportCount: number;
  readonly upheldCount: number;
}

/** A moderator's action on the case, oldest first. */
export interface CaseAction {
  readonly id: Id;
  readonly action: ModerationActionKind;
  readonly actorName: string;
  readonly at: IsoTimestamp;
  /** Suspensions: for how many days. */
  readonly days: number | null;
  readonly note: string;
}

/** One case in full: its reports, the conversation around it, and the history of both sides. */
export interface ModerationCaseDetail {
  readonly case: ModerationCase;
  readonly reports: readonly CaseReport[];
  /** Messages around a reported message (empty for other targets). */
  readonly context: readonly CaseContextMessage[];
  /** Earlier cases about the subject, newest first. */
  readonly subjectHistory: readonly CaseHistoryEntry[];
  readonly reporters: readonly ReporterRecord[];
  readonly actions: readonly CaseAction[];
}

/**
 * Act on one or more cases (bulk: 1–100 ids). `days` is required for `suspend` (1–365) and ignored otherwise;
 * `note` is kept with the action. Acting on a closed case answers `conflict` (escalating an escalated one too).
 */
export interface ActOnModerationCasesRequest {
  readonly caseIds: readonly Id[];
  readonly action: ModerationActionKind;
  readonly days?: number;
  readonly note: string;
}

/** The cases after the action. */
export interface ModerationCases {
  readonly cases: readonly ModerationCase[];
}

// @gen:types

export const moderationApi = defineApi({
  endpoints: {
    createReport: endpoint.post('/v1/reports').body<CreateReportRequest>().returns<Report>(),
    listMyReports: endpoint.get('/v1/reports').query<ListMyReportsQuery>().returns<CursorPage<Report>>(),
    listBlockedPeople: endpoint.get('/v1/blocks').returns<BlockedPeople>(),
    blockPerson: endpoint.post('/v1/blocks').body<BlockPersonRequest>().returns<BlockedPerson>(),
    unblockPerson: endpoint.delete('/v1/blocks/:personId').returns<null>(),
    listMutes: endpoint.get('/v1/mutes').returns<Mutes>(),
    createMute: endpoint.post('/v1/mutes').body<CreateMuteRequest>().returns<Mute>(),
    deleteMute: endpoint.delete('/v1/mutes/:muteId').returns<null>(),
    listModerationCases: endpoint
      .get('/v1/moderation/cases')
      .query<ListModerationCasesQuery>()
      .returns<CursorPage<ModerationCase>>(),
    getModerationCase: endpoint.get('/v1/moderation/cases/:caseId').returns<ModerationCaseDetail>(),
    actOnModerationCases: endpoint
      .post('/v1/moderation/actions')
      .body<ActOnModerationCasesRequest>()
      .returns<ModerationCases>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    createReport: (body: CreateReportRequest, options?: RequestOptions) => request('createReport', { body }, options),
    listMyReports: (query: ListMyReportsQuery, options?: RequestOptions) =>
      request('listMyReports', { query }, options),
    listBlockedPeople: (options?: RequestOptions) => request('listBlockedPeople', {}, options),
    blockPerson: (body: BlockPersonRequest, options?: RequestOptions) => request('blockPerson', { body }, options),
    unblockPerson: (personId: Id, options?: RequestOptions) =>
      request('unblockPerson', { path: { personId } }, options),
    listMutes: (options?: RequestOptions) => request('listMutes', {}, options),
    createMute: (body: CreateMuteRequest, options?: RequestOptions) => request('createMute', { body }, options),
    deleteMute: (muteId: Id, options?: RequestOptions) => request('deleteMute', { path: { muteId } }, options),
    listModerationCases: (query: ListModerationCasesQuery, options?: RequestOptions) =>
      request('listModerationCases', { query }, options),
    getModerationCase: (caseId: Id, options?: RequestOptions) =>
      request('getModerationCase', { path: { caseId } }, options),
    actOnModerationCases: (body: ActOnModerationCasesRequest, options?: RequestOptions) =>
      request('actOnModerationCases', { body }, options),
    // @gen:client
  }),
});
