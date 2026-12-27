/**
 * Trust and safety — THE registry the app's moderation UI is built from (capability group `moderation`,
 * config/capabilities.ts; recipe docs/recipes/moderation-and-safety.md):
 *  - REPORT_REASONS: the reason categories a report offers, in order, each with the targets it applies to and the
 *    severity a case starts at (the backend may raise it). A reason's words are `moderation.reasons.<id>` in the copy
 *    catalog (typecheck fails while one is missing). Add one: an entry here, its copy, and the backend's list.
 *  - CASE_SEVERITIES and REVIEW_DEADLINE_HOURS: how urgent a case is, and how long a moderator has before the queue
 *    shows it as overdue (the age indicator turns to a warning at half the time).
 *  - SUSPEND_DAYS: the choices of "Suspend for…".
 *  - MODERATION_CONTACT: where people reach the team that reviews reports (app stores ask for published contact
 *    details); shown in the report dialog and the safety settings. Replace the placeholders before release.
 * Dependency-free on purpose: the app, Node tooling and the mock backend all import it.
 */

/** What can be reported. A `message` is any message: a person's, or an assistant reply ("report AI output"). */
export const REPORT_TARGET_KINDS = ['message', 'person', 'conversation', 'app', 'file'] as const;
export type ReportTargetKind = (typeof REPORT_TARGET_KINDS)[number];

/** How urgent a case is, least first. */
export const CASE_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type CaseSeverity = (typeof CASE_SEVERITIES)[number];

export interface ReportReasonDefinition {
  readonly id: string;
  /** The targets the reason is offered for. */
  readonly targets: readonly ReportTargetKind[];
  /** The severity a new case with this reason starts at. */
  readonly severity: CaseSeverity;
  /** The details field is required (an "other" reason must say what). */
  readonly detailsRequired?: boolean;
}

const ALL: readonly ReportTargetKind[] = REPORT_TARGET_KINDS;
const CONTENT: readonly ReportTargetKind[] = ['message', 'conversation', 'app', 'file'];

export const REPORT_REASONS = [
  { id: 'spam', targets: ALL, severity: 'low' },
  { id: 'harassment', targets: ALL, severity: 'high' },
  { id: 'hate', targets: ALL, severity: 'high' },
  { id: 'sexual', targets: ALL, severity: 'high' },
  { id: 'selfHarm', targets: ALL, severity: 'critical' },
  { id: 'violence', targets: ALL, severity: 'high' },
  { id: 'illegal', targets: ALL, severity: 'critical' },
  { id: 'impersonation', targets: ['person', 'app', 'conversation'], severity: 'medium' },
  { id: 'misinformation', targets: CONTENT, severity: 'medium' },
  { id: 'other', targets: ALL, severity: 'low', detailsRequired: true },
  // @gen:report-reasons (new reasons go above this line)
] as const satisfies readonly ReportReasonDefinition[];

export type ReportReasonId = (typeof REPORT_REASONS)[number]['id'];

/** The reasons offered for a target kind, in registry order. */
export function reasonsFor(kind: ReportTargetKind): readonly (typeof REPORT_REASONS)[number][] {
  return REPORT_REASONS.filter((reason) => (reason.targets as readonly ReportTargetKind[]).includes(kind));
}

/** Whether the reason `id` requires details (`detailsRequired`). */
export function reasonNeedsDetails(id: string): boolean {
  return REPORT_REASONS.some((reason) => reason.id === id && 'detailsRequired' in reason && reason.detailsRequired);
}

/** Whether `id` is a reason of the registry (the mock backend refuses others, as a server would). */
export function isReportReason(id: string): id is ReportReasonId {
  return REPORT_REASONS.some((reason) => reason.id === id);
}

/** Hours a moderator has to review a new case, by severity (the queue's age indicator). */
export const REVIEW_DEADLINE_HOURS: Readonly<Record<CaseSeverity, number>> = {
  low: 72,
  medium: 24,
  high: 8,
  critical: 1,
};

/** The choices of "Suspend for…", in days. */
export const SUSPEND_DAYS = [1, 3, 7, 30] as const;

/** Most characters of a report's details (the server's limit too). */
export const REPORT_DETAILS_MAX = 1000;

/**
 * Where people reach the moderation team (Apple App Review Guideline 1.2 asks for published contact information).
 * Placeholders: replace them before release (docs/recipes/moderation-and-safety.md › Before release).
 */
export const MODERATION_CONTACT = {
  email: 'safety@example.com',
  /** The community guidelines people agree to (https). */
  guidelinesUrl: 'https://example.com/community-guidelines',
} as const;
