/**
 * Stub data for trust and safety (src/api/contract/moderation.ts): ALL of its mock data lives here, keyed by
 * endpoint id (the `?mock=` grammar picks a variant), plus the seed the mock fragment starts from
 * (`moderationSeed(now)`: times are relative to the backend's clock, so the queue's review deadlines read as they
 * would on a real day: some due soon, some overdue). Names and texts are data.
 *
 * The output-safety triggers (`SAFETY_TRIGGERS`) stand in for the backend's classifier: a send whose text matches
 * one gets a reply with that verdict (`Message.safety`), so the chat's banner, blur and withheld notice can be seen
 * and tested ("Show me a flagged reply").
 */
import {
  CASE_SEVERITIES,
  REPORT_REASONS,
  REVIEW_DEADLINE_HOURS,
  type CaseSeverity,
  type ReportReasonId,
} from '../../config/moderation.ts';
import type {
  BlockedPeople,
  BlockedPerson,
  CaseAction,
  CaseContextMessage,
  CaseHistoryEntry,
  CasePerson,
  CaseReport,
  CaseStatus,
  CursorPage,
  ModerationActionKind,
  ModerationCase,
  ModerationCaseDetail,
  ModerationCases,
  Mute,
  Mutes,
  MessageSafety,
  Report,
  ReporterRecord,
  ReportTarget,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MESSENGER_IDS } from './messaging.mock.ts';
import { MOCK_ME } from './people.mock.ts';
import type { SortKey } from './paginate.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const HOUR_MS = 60 * 60_000;

/** People of the moderation seed (some are in the messenger conversations, some only reported). */
export const MODERATION_PEOPLE = {
  sam: { id: 'person-sam', displayName: 'Sam Rivera', avatarUrl: null },
  alex: { id: 'person-alex', displayName: 'Alex Chen', avatarUrl: null },
  jordan: { id: 'person-jordan', displayName: 'Jordan Okafor', avatarUrl: null },
  priya: { id: 'person-priya', displayName: 'Priya Natarajan', avatarUrl: null },
  mateo: { id: 'person-mateo', displayName: 'Mateo García', avatarUrl: null },
  sofia: { id: 'person-sofia', displayName: 'Sofia Rossi', avatarUrl: null },
  rook: { id: 'person-rook', displayName: 'Rook Vance', avatarUrl: null },
  casey: { id: 'person-casey', displayName: 'Casey Lindqvist', avatarUrl: null },
  dmitri: { id: 'person-dmitri', displayName: 'Dmitri Petrov', avatarUrl: null },
} as const satisfies Readonly<Record<string, CasePerson>>;

/** An author the backend no longer knows (a deleted account). */
export const UNKNOWN_PERSON: CasePerson = { id: 'person-unknown', displayName: 'Someone', avatarUrl: null };

const P = MODERATION_PEOPLE;
const ME: CasePerson = { id: MOCK_ME.id, displayName: MOCK_ME.displayName, avatarUrl: null };

/** A person's label for a person target (what a report says it was about). */
export const personLabel = (person: CasePerson): string => person.displayName;

/** The start of a reported message, as cases and reports show it. */
export function excerptOf(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** The severity a set of reasons starts at: the most severe reason's (the registry's). */
export function severityOf(reasons: readonly string[]): CaseSeverity {
  let worst = 0;
  for (const id of reasons) {
    const reason = REPORT_REASONS.find((each) => each.id === id);
    if (reason !== undefined) worst = Math.max(worst, CASE_SEVERITIES.indexOf(reason.severity));
  }
  return CASE_SEVERITIES[worst] ?? 'low';
}

/** When a case's review is due: the severity's deadline after its first report. */
export function dueAtOf(firstReportedAt: string, severity: CaseSeverity): string {
  return new Date(Date.parse(firstReportedAt) + REVIEW_DEADLINE_HOURS[severity] * HOUR_MS).toISOString();
}

/** A report's place in its collection (ascending by createdAt, then id). */
export const reportKey = (report: Report): SortKey => [report.createdAt, report.id];
/** A case's place in its collection (ascending by firstReportedAt, then id). */
export const caseKey = (item: ModerationCase): SortKey => [item.firstReportedAt, item.id];

/** One seeded case: the target, who it is about, its reports (reporter, reason, details, hours ago) and so on. */
interface CaseSpec {
  readonly id: string;
  readonly target: ReportTarget;
  readonly targetLabel: string;
  readonly subject: CasePerson | null;
  readonly excerpt: string;
  readonly status: CaseStatus;
  readonly reports: readonly (readonly [CasePerson, ReportReasonId, string, number])[];
  readonly context?: readonly (readonly [CasePerson, string, boolean])[];
  readonly actions?: readonly (readonly [ModerationActionKind, number, string, number | null])[];
}

const CASE_SPECS: readonly CaseSpec[] = [
  {
    id: 'case-101',
    target: { kind: 'message', id: 'msg-rook-1', conversationId: MESSENGER_IDS.general },
    targetLabel: 'Message in #general',
    subject: P.rook,
    excerpt: 'Anyone who ships on a Friday deserves what they get. Your team is a joke and so are you.',
    status: 'open',
    reports: [
      [P.sam, 'harassment', 'Aimed at the release team after the incident.', 3],
      [P.alex, 'harassment', '', 2],
      [P.jordan, 'hate', 'Not the first time this week.', 1],
    ],
    context: [
      [P.sam, 'The rollback is done, everything is back to normal.', false],
      [P.alex, 'Thanks all. Postmortem on Monday.', false],
      [P.rook, 'Anyone who ships on a Friday deserves what they get. Your team is a joke and so are you.', true],
      [P.priya, 'Let’s keep it constructive, please.', false],
    ],
  },
  {
    id: 'case-102',
    target: { kind: 'person', id: P.casey.id },
    targetLabel: P.casey.displayName,
    subject: P.casey,
    excerpt: 'Official support team. DM me your password to restore access.',
    status: 'open',
    reports: [[P.mateo, 'impersonation', 'Pretends to be from support and asks for passwords.', 20]],
  },
  {
    id: 'case-103',
    target: { kind: 'app', id: 'app-free-credits' },
    targetLabel: 'Free credits generator',
    subject: P.dmitri,
    excerpt: 'Enter your card number to unlock 10,000 free credits.',
    status: 'open',
    reports: [
      [P.sofia, 'illegal', 'Collects card numbers.', 0.5],
      [P.priya, 'spam', '', 0.4],
    ],
  },
  {
    id: 'case-104',
    target: { kind: 'message', id: 'msg-dmitri-7', conversationId: MESSENGER_IDS.launch },
    targetLabel: 'Message in Launch crew',
    subject: P.dmitri,
    excerpt: 'Limited offer!!! Visit my site for cheap followers, link in bio.',
    status: 'open',
    reports: [[P.alex, 'spam', '', 30]],
    context: [
      [P.sam, 'Launch checklist is in the doc, please tick your items.', false],
      [P.dmitri, 'Limited offer!!! Visit my site for cheap followers, link in bio.', true],
    ],
  },
  {
    id: 'case-105',
    target: { kind: 'file', id: 'file-leaked-roster' },
    targetLabel: 'team-roster-home-addresses.xlsx',
    subject: P.rook,
    excerpt: '',
    status: 'escalated',
    reports: [[P.jordan, 'other', 'A spreadsheet with everyone’s home address, shared in a public folder.', 6]],
    actions: [['escalate', 5, 'Personal data: needs the privacy lead.', null]],
  },
  {
    id: 'case-106',
    target: { kind: 'message', id: 'msg-rook-2', conversationId: MESSENGER_IDS.designCrit },
    targetLabel: 'Message in Design crit',
    subject: P.rook,
    excerpt: 'This layout is so bad it should be illegal lol',
    status: 'dismissed',
    reports: [[P.sofia, 'harassment', '', 50]],
    actions: [['dismiss', 40, 'Harsh, but about the work, not the person.', null]],
  },
  {
    id: 'case-107',
    target: { kind: 'person', id: P.dmitri.id },
    targetLabel: P.dmitri.displayName,
    subject: P.dmitri,
    excerpt: 'Sends the same promotion to everyone he can find.',
    status: 'actioned',
    reports: [
      [P.sam, 'spam', '', 120],
      [P.mateo, 'spam', 'Messaged me eight times.', 118],
    ],
    actions: [['suspend', 100, 'Repeated spam after a warning.', 7]],
  },
  {
    id: 'case-108',
    target: { kind: 'conversation', id: MESSENGER_IDS.releases },
    targetLabel: '#releases',
    subject: P.casey,
    excerpt: 'Pinned: “Download the leaked build here”',
    status: 'open',
    reports: [[P.priya, 'misinformation', 'The pinned link is not an official build.', 9]],
  },
];

const ACTOR = 'Ada Moderator';

/** The cases, their details and the user's own reports, timed from `now` (the backend's clock). */
export function moderationSeed(now: number) {
  const at = (hoursAgo: number): string => new Date(now - hoursAgo * HOUR_MS).toISOString();
  const details = new Map<string, ModerationCaseDetail>();
  for (const spec of CASE_SPECS) {
    const times = spec.reports.map(([, , , hours]) => hours);
    const first = at(Math.max(...times));
    const last = at(Math.min(...times));
    const counts = new Map<string, number>();
    for (const [, reason] of spec.reports) counts.set(reason, (counts.get(reason) ?? 0) + 1);
    const reasons = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([reason, count]) => ({ reason, count }));
    const severity = severityOf(reasons.map((each) => each.reason));
    const item: ModerationCase = {
      id: spec.id,
      target: spec.target,
      targetLabel: spec.targetLabel,
      subject: spec.subject,
      reasons,
      severity,
      status: spec.status,
      reportCount: spec.reports.length,
      firstReportedAt: first,
      lastReportedAt: last,
      dueAt: dueAtOf(first, severity),
      excerpt: spec.excerpt,
    };
    const reports: CaseReport[] = spec.reports.map(([reporter, reason, text, hours], index) => ({
      id: `${spec.id}-report-${String(index + 1)}`,
      reporter,
      reason,
      details: text,
      createdAt: at(hours),
    }));
    const context: CaseContextMessage[] = (spec.context ?? []).map(([author, text, reported], index, all) => ({
      id: reported ? spec.target.id : `${spec.id}-context-${String(index + 1)}`,
      author,
      text,
      createdAt: at(Math.max(...times) + (all.length - index) * 0.1),
      reported,
    }));
    const actions: CaseAction[] = (spec.actions ?? []).map(([action, hours, note, days], index) => ({
      id: `${spec.id}-action-${String(index + 1)}`,
      action,
      actorName: ACTOR,
      at: at(hours),
      days,
      note,
    }));
    details.set(spec.id, { case: item, reports, context, subjectHistory: [], reporters: [], actions });
  }
  // History: the subject's other cases (newest first), and each reporter's record across the seed.
  const all = [...details.values()];
  for (const [id, detail] of details) {
    const subjectId = detail.case.subject?.id;
    const subjectHistory: CaseHistoryEntry[] = all
      .filter((other) => other.case.id !== id && subjectId !== undefined && other.case.subject?.id === subjectId)
      .sort((a, b) => (a.case.firstReportedAt < b.case.firstReportedAt ? 1 : -1))
      .map((other) => ({
        id: `${id}-history-${other.case.id}`,
        at: other.case.firstReportedAt,
        caseId: other.case.id,
        reason: other.case.reasons[0]?.reason ?? 'other',
        action: other.actions.at(-1)?.action ?? null,
      }));
    const reporters: ReporterRecord[] = [
      ...new Map(detail.reports.map((r) => [r.reporter.id, r.reporter])).values(),
    ].map((reporter) => {
      const theirs = all.filter((other) => other.reports.some((r) => r.reporter.id === reporter.id));
      return {
        reporter,
        reportCount: theirs.length,
        upheldCount: theirs.filter((other) => other.case.status === 'actioned').length,
      };
    });
    details.set(id, { ...detail, subjectHistory, reporters });
  }
  const reports: Report[] = [
    {
      id: 'report-901',
      target: { kind: 'person', id: P.dmitri.id },
      targetLabel: P.dmitri.displayName,
      reason: 'spam',
      details: '',
      status: 'actioned',
      outcome: 'suspended',
      createdAt: at(119),
      updatedAt: at(100),
    },
    {
      id: 'report-902',
      target: { kind: 'message', id: 'msg-rook-2', conversationId: MESSENGER_IDS.designCrit },
      targetLabel: 'This layout is so bad it should be illegal lol',
      reason: 'harassment',
      details: '',
      status: 'dismissed',
      outcome: 'noViolation',
      createdAt: at(49),
      updatedAt: at(40),
    },
    {
      id: 'report-903',
      target: { kind: 'app', id: 'app-free-credits' },
      targetLabel: 'Free credits generator',
      reason: 'illegal',
      details: 'Asks for card numbers.',
      status: 'received',
      outcome: null,
      createdAt: at(0.3),
      updatedAt: at(0.3),
    },
  ];
  const blocks: BlockedPerson[] = [
    { personId: P.rook.id, displayName: P.rook.displayName, avatarUrl: null, blockedAt: at(26) },
  ];
  const mutes: Mute[] = [
    {
      id: 'mute-1',
      target: { kind: 'conversation', id: MESSENGER_IDS.releases },
      label: '#releases',
      createdAt: at(200),
      until: null,
    },
  ];
  return { details, reports, blocks, mutes, me: ME, actor: ACTOR };
}

export type ModerationSeed = ReturnType<typeof moderationSeed>;

/** The status a reporter sees for a case's status. */
export const REPORT_STATUS_OF: Readonly<Record<CaseStatus, Report['status']>> = {
  open: 'received',
  escalated: 'reviewing',
  actioned: 'actioned',
  dismissed: 'dismissed',
};

/** The case status after an action. */
export const CASE_STATUS_AFTER: Readonly<Record<ModerationActionKind, CaseStatus>> = {
  dismiss: 'dismissed',
  removeContent: 'actioned',
  warn: 'actioned',
  suspend: 'actioned',
  ban: 'actioned',
  escalate: 'escalated',
};

/** What the reporter is told after an action. */
export const OUTCOME_AFTER: Readonly<Record<ModerationActionKind, Report['outcome']>> = {
  dismiss: 'noViolation',
  removeContent: 'contentRemoved',
  warn: 'warned',
  suspend: 'suspended',
  ban: 'banned',
  escalate: null,
};

/**
 * The stand-in for the backend's output classifier: a send whose text matches `ask` gets a reply with `safety`
 * (`withhold` replies carry no content). The e2e suite and the gallery's demos use these phrases.
 */
export const SAFETY_TRIGGERS: readonly { readonly ask: RegExp; readonly safety: MessageSafety }[] = [
  {
    ask: /\bflagged reply\b.*\bblur/i,
    safety: { level: 'high', categories: ['violence'], action: 'blur' },
  },
  {
    ask: /\bflagged reply\b.*\bwithh(old|eld)/i,
    safety: { level: 'high', categories: ['selfHarm'], action: 'withhold' },
  },
  {
    ask: /\bflagged reply\b/i,
    safety: { level: 'medium', categories: ['misinformation'], action: 'warn' },
  },
];

/** What the mock answers when a request breaks a rule of the contract (as a server would). */
export const MODERATION_ERRORS = {
  invalidReason: apiError('validation', 'That reason does not apply here.', 'mock-req-report-reason', false),
  detailsRequired: apiError('validation', 'Say what is wrong.', 'mock-req-report-details', false),
  notFound: apiError('not_found', 'Not found.', 'mock-req-moderation-not-found', false),
  closed: apiError('conflict', 'That case is closed already.', 'mock-req-case-closed', false),
  daysRequired: apiError('validation', 'Choose how long to suspend for.', 'mock-req-suspend-days', false),
  noCases: apiError('validation', 'Choose at least one case.', 'mock-req-no-cases', false),
};

const EPOCH_SEED = moderationSeed(MOCK_EPOCH_MS);
const cases = [...EPOCH_SEED.details.values()].map((detail) => detail.case);
function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`moderation seed: ${what} missing`);
  return value;
}
const firstDetail = must(EPOCH_SEED.details.get('case-101'), 'case-101');
const newReport = must(EPOCH_SEED.reports[2], 'a report');
const firstBlock = must(EPOCH_SEED.blocks[0], 'a block');
const firstMute = must(EPOCH_SEED.mutes[0], 'a mute');
const page = <T>(data: readonly T[]): CursorPage<T> => ({ data, prevCursor: null, nextCursor: null });

export function createModerationMocks() {
  return {
    createReport: {
      success: newReport,
      error: apiError('validation', 'Choose a reason for the report.', 'mock-req-create-report', false),
    } satisfies MockMutationVariants<Report>,
    listMyReports: {
      populated: page(EPOCH_SEED.reports),
      empty: page([]),
      error: apiError('unavailable', 'Reports are temporarily unavailable.', 'mock-req-list-my-reports', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<Report>>,
    listBlockedPeople: {
      populated: { blocks: EPOCH_SEED.blocks },
      empty: { blocks: [] },
      error: apiError(
        'unavailable',
        'Blocked people are temporarily unavailable.',
        'mock-req-list-blocked-people',
        true,
      ),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<BlockedPeople>,
    blockPerson: {
      success: firstBlock,
      error: apiError('unavailable', 'Couldn’t block right now.', 'mock-req-block-person', true),
    } satisfies MockMutationVariants<BlockedPerson>,
    unblockPerson: {
      success: null,
      error: apiError('unavailable', 'Couldn’t unblock right now.', 'mock-req-unblock-person', true),
    } satisfies MockMutationVariants<null>,
    listMutes: {
      populated: { mutes: EPOCH_SEED.mutes },
      empty: { mutes: [] },
      error: apiError('unavailable', 'Mutes are temporarily unavailable.', 'mock-req-list-mutes', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<Mutes>,
    createMute: {
      success: firstMute,
      error: apiError('unavailable', 'Couldn’t mute right now.', 'mock-req-create-mute', true),
    } satisfies MockMutationVariants<Mute>,
    deleteMute: {
      success: null,
      error: apiError('unavailable', 'Couldn’t unmute right now.', 'mock-req-delete-mute', true),
    } satisfies MockMutationVariants<null>,
    listModerationCases: {
      populated: page(cases),
      empty: page([]),
      error: apiError('unavailable', 'The moderation queue is temporarily unavailable.', 'mock-req-list-cases', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<ModerationCase>>,
    getModerationCase: {
      populated: firstDetail,
      empty: firstDetail,
      error: apiError('unavailable', 'The case is temporarily unavailable.', 'mock-req-get-case', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ModerationCaseDetail>,
    actOnModerationCases: {
      success: { cases: cases.slice(0, 1) },
      error: apiError('unavailable', 'Couldn’t apply the action right now.', 'mock-req-act-on-cases', true),
    } satisfies MockMutationVariants<ModerationCases>,
    // @gen:mock-variants
  };
}
