/**
 * Trust and safety's mock fragment (src/api/contract/moderation.ts): the user's reports, blocks and mutes, and the
 * organisation's moderation cases, in memory for the backend's lifetime; seeded from src/mocks/moderation.mock.ts
 * (it holds no data itself), timed from the backend's clock on first use. A report also opens (or adds to) the case
 * of its target, so a report made in the chat shows in Admin › Moderation. Queue endpoints check
 * `moderation.review` first, as a server would, and every moderation action is recorded in the audit log.
 */
import { isReportReason, reasonNeedsDetails, REPORT_REASONS } from '../../../../config/moderation.ts';
import type {
  AuditAction,
  CaseContextMessage,
  CasePerson,
  CreateReportRequest,
  Id,
  Message,
  ModerationActionKind,
  ModerationCase,
  ModerationCaseDetail,
  moderationApi,
  Report,
  ReportTarget,
  StreamRequest,
} from '../../contract/index.ts';
import { appsApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import {
  CASE_STATUS_AFTER,
  caseKey,
  dueAtOf,
  excerptOf,
  MODERATION_ERRORS,
  moderationSeed,
  OUTCOME_AFTER,
  REPORT_STATUS_OF,
  reportKey,
  SAFETY_TRIGGERS,
  UNKNOWN_PERSON,
  severityOf,
  type ModerationSeed,
} from '../../../mocks/moderation.mock.ts';
import { arraySequence, compareKeys } from '../../../mocks/paginate.ts';
import type { MockContext, MockFeature } from './context.ts';

/** The audit action each moderation action records. */
const AUDIT_OF: Readonly<Record<ModerationActionKind, AuditAction>> = {
  dismiss: 'moderation.dismissed',
  removeContent: 'moderation.contentRemoved',
  warn: 'moderation.warned',
  suspend: 'moderation.suspended',
  ban: 'moderation.banned',
  escalate: 'moderation.escalated',
};

/** How many messages before and after a reported one the case shows. */
const CONTEXT_AROUND = 2;

const fail = (error: { readonly error: ApiFailure['body'] }): never => {
  throw new ApiFailure(error.error);
};

/** Who and what a target is, from the backend's other stores (labels, the subject, a message's context). */
function describeTarget(
  mock: MockContext,
  target: ReportTarget,
): {
  readonly label: string;
  readonly subject: CasePerson | null;
  readonly excerpt: string;
  readonly context: CaseContextMessage[];
} {
  const person = (id: Id): CasePerson | null => {
    const found = mock.people.get(id);
    return found === undefined ? null : { id: found.id, displayName: found.displayName, avatarUrl: found.avatarUrl };
  };
  switch (target.kind) {
    case 'person': {
      const subject = person(target.id);
      return { label: subject?.displayName ?? target.id, subject, excerpt: '', context: [] };
    }
    case 'message': {
      const thread =
        target.conversationId === undefined ? undefined : mock.chat.conversations.thread(target.conversationId);
      const message = thread?.find(target.id);
      if (thread === undefined || message === undefined)
        return { label: target.id, subject: null, excerpt: '', context: [] };
      const authorOf = (id: Id | undefined): CasePerson => (id === undefined ? null : person(id)) ?? UNKNOWN_PERSON;
      const context: CaseContextMessage[] = [];
      for (let at = message.position - CONTEXT_AROUND; at <= message.position + CONTEXT_AROUND; at++) {
        const around = thread.at(at);
        if (around === undefined) continue;
        context.push({
          id: around.id,
          author: authorOf(around.author?.id),
          text: around.content,
          createdAt: around.createdAt,
          reported: around.id === message.id,
        });
      }
      const excerpt = excerptOf(message.content);
      return { label: excerpt === '' ? target.id : excerpt, subject: authorOf(message.author?.id), excerpt, context };
    }
    case 'app': {
      const app = mock.apps.get(target.id);
      return {
        label: app?.title ?? target.id,
        subject: app === undefined ? null : person(app.ownerId),
        excerpt: app?.description ?? '',
        context: [],
      };
    }
    case 'conversation': {
      const record = mock.chat.conversations.get(target.id);
      return { label: record?.title ?? target.id, subject: null, excerpt: '', context: [] };
    }
    case 'file':
      return { label: target.id, subject: null, excerpt: '', context: [] };
  }
}

const sameTarget = (a: ReportTarget, b: ReportTarget): boolean => a.kind === b.kind && a.id === b.id;

/**
 * The mock's stand-in for the backend's output classifier (the hook a real backend runs on every finished reply,
 * docs/recipes/moderation-and-safety.md › Output classifier): a reply to a send matching a SAFETY_TRIGGERS phrase
 * carries that verdict, and a withheld one loses its content and parts, as a server sends it.
 */
export function withSafety(message: Message, request: StreamRequest): Message {
  if (request.kind === 'regenerate' || message.status !== 'complete') return message;
  const trigger = SAFETY_TRIGGERS.find((each) => each.ask.test(request.request.content));
  if (trigger === undefined) return message;
  const { safety } = trigger;
  return safety.action === 'withhold' ? { ...message, content: '', parts: [], safety } : { ...message, safety };
}

export const createModerationMock: MockFeature<typeof moderationApi> = (mock) => {
  const variants = mock.data.endpoints;
  let state: ModerationSeed | null = null;
  const seed = (): ModerationSeed => (state ??= moderationSeed(mock.now()));
  const me = (): CasePerson => seed().me;

  /** Adds the report to its target's open case, or opens one. */
  const fileCase = (request: CreateReportRequest, described: ReturnType<typeof describeTarget>, now: string): void => {
    const { details } = seed();
    const open = [...details.values()].find(
      (detail) =>
        sameTarget(detail.case.target, request.target) &&
        (detail.case.status === 'open' || detail.case.status === 'escalated'),
    );
    const report = {
      id: mock.newId(),
      reporter: me(),
      reason: request.reason,
      details: request.details,
      createdAt: now,
    };
    if (open !== undefined) {
      const reports = [...open.reports, report];
      const counts = new Map<string, number>();
      for (const each of reports) counts.set(each.reason, (counts.get(each.reason) ?? 0) + 1);
      const reasons = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([reason, count]) => ({ reason, count }));
      const severity = severityOf(reasons.map((each) => each.reason));
      details.set(open.case.id, {
        ...open,
        reports,
        case: {
          ...open.case,
          reasons,
          severity,
          reportCount: reports.length,
          lastReportedAt: now,
          dueAt: dueAtOf(open.case.firstReportedAt, severity),
        },
      });
      return;
    }
    const severity = severityOf([request.reason]);
    const id = mock.newId();
    details.set(id, {
      case: {
        id,
        target: request.target,
        targetLabel: described.label,
        subject: described.subject,
        reasons: [{ reason: request.reason, count: 1 }],
        severity,
        status: 'open',
        reportCount: 1,
        firstReportedAt: now,
        lastReportedAt: now,
        dueAt: dueAtOf(now, severity),
        excerpt: described.excerpt,
      },
      reports: [report],
      context: described.context,
      subjectHistory: [],
      reporters: [{ reporter: me(), reportCount: 1, upheldCount: 0 }],
      actions: [],
    });
  };

  const block = (personId: Id): void => {
    const { blocks } = seed();
    if (blocks.some((each) => each.personId === personId)) return;
    const person = mock.people.get(personId);
    if (person === undefined) fail(MODERATION_ERRORS.notFound);
    blocks.unshift({
      personId,
      displayName: person?.displayName ?? personId,
      avatarUrl: person?.avatarUrl ?? null,
      blockedAt: mock.iso(),
    });
  };

  const detailOf = (caseId: Id): ModerationCaseDetail => {
    const detail = seed().details.get(caseId);
    return detail ?? fail(MODERATION_ERRORS.notFound);
  };

  return {
    createReport: async ({ body }, ctx) => {
      // An app's case reads its title and owner from the apps fragment's store (`mock.apps`).
      if (body.target.kind === 'app') await mock.need(appsApi);
      return mock.mutation(
        'createReport',
        { target: body.target.kind, reason: body.reason },
        ctx,
        variants.createReport,
        () => {
          const reason = REPORT_REASONS.find((each) => each.id === body.reason);
          if (
            !isReportReason(body.reason) ||
            reason === undefined ||
            !(reason.targets as readonly string[]).includes(body.target.kind)
          )
            fail(MODERATION_ERRORS.invalidReason);
          if (reasonNeedsDetails(body.reason) && body.details.trim() === '') fail(MODERATION_ERRORS.detailsRequired);
          const now = mock.iso();
          const described = describeTarget(mock, body.target);
          const { reports } = seed();
          const earlier = reports.findIndex((each) => sameTarget(each.target, body.target));
          const report: Report = {
            id: earlier >= 0 ? (reports[earlier]?.id ?? mock.newId()) : mock.newId(),
            target: body.target,
            targetLabel: described.label,
            reason: body.reason,
            details: body.details,
            status: 'received',
            outcome: null,
            createdAt: earlier >= 0 ? (reports[earlier]?.createdAt ?? now) : now,
            updatedAt: now,
          };
          if (earlier >= 0) reports.splice(earlier, 1, report);
          else reports.push(report);
          fileCase(body, described, now);
          if (body.alsoBlock) {
            const personId = body.target.kind === 'person' ? body.target.id : described.subject?.id;
            if (
              personId !== undefined &&
              personId !== me().id &&
              (body.target.kind === 'person' || body.target.kind === 'message')
            )
              block(personId);
          }
          return report;
        },
      );
    },
    listMyReports: ({ query }, ctx) =>
      mock.query('listMyReports', undefined, { query }, ctx, variants.listMyReports, (mode) => {
        if (mode === 'empty') return variants.listMyReports.empty;
        const sorted = [...seed().reports].sort((a, b) => compareKeys(reportKey(a), reportKey(b)));
        return mock.page(arraySequence(sorted, reportKey), query);
      }),
    listBlockedPeople: (_params, ctx) =>
      mock.query('listBlockedPeople', undefined, null, ctx, variants.listBlockedPeople, (mode) =>
        mode === 'empty' ? variants.listBlockedPeople.empty : { blocks: [...seed().blocks] },
      ),
    blockPerson: ({ body }, ctx) =>
      mock.mutation('blockPerson', { personId: body.personId }, ctx, variants.blockPerson, () => {
        block(body.personId);
        return seed().blocks.find((each) => each.personId === body.personId) ?? fail(MODERATION_ERRORS.notFound);
      }),
    unblockPerson: ({ path }, ctx) =>
      mock.mutation('unblockPerson', { personId: path.personId }, ctx, variants.unblockPerson, () => {
        const { blocks } = seed();
        const at = blocks.findIndex((each) => each.personId === path.personId);
        if (at >= 0) blocks.splice(at, 1);
        return null;
      }),
    listMutes: (_params, ctx) =>
      mock.query('listMutes', undefined, null, ctx, variants.listMutes, (mode) =>
        mode === 'empty' ? variants.listMutes.empty : { mutes: [...seed().mutes] },
      ),
    createMute: ({ body }, ctx) =>
      mock.mutation('createMute', { target: body.target.kind }, ctx, variants.createMute, () => {
        const { mutes } = seed();
        const existing = mutes.findIndex(
          (each) => each.target.kind === body.target.kind && each.target.id === body.target.id,
        );
        const label =
          body.target.kind === 'person'
            ? (mock.people.get(body.target.id)?.displayName ?? body.target.id)
            : (mock.chat.conversations.get(body.target.id)?.title ?? body.target.id);
        const mute = {
          id: existing >= 0 ? (mutes[existing]?.id ?? mock.newId()) : mock.newId(),
          target: body.target,
          label,
          createdAt: mock.iso(),
          until: body.until,
        };
        if (existing >= 0) mutes.splice(existing, 1, mute);
        else mutes.push(mute);
        return mute;
      }),
    deleteMute: ({ path }, ctx) =>
      mock.mutation('deleteMute', { muteId: path.muteId }, ctx, variants.deleteMute, () => {
        const { mutes } = seed();
        const at = mutes.findIndex((each) => each.id === path.muteId);
        if (at < 0) fail(MODERATION_ERRORS.notFound);
        mutes.splice(at, 1);
        return null;
      }),
    listModerationCases: ({ query }, ctx) =>
      mock.query('listModerationCases', undefined, { query }, ctx, variants.listModerationCases, (mode) => {
        if (mode === 'empty') return variants.listModerationCases.empty;
        const shown = [...seed().details.values()]
          .map((detail) => detail.case)
          .filter(
            (item) =>
              (query.status === undefined || item.status === query.status) &&
              (query.severity === undefined || item.severity === query.severity) &&
              (query.reason === undefined || item.reasons.some((each) => each.reason === query.reason)),
          )
          .sort((a, b) => compareKeys(caseKey(a), caseKey(b)));
        return mock.page(arraySequence(shown, caseKey), query);
      }),
    getModerationCase: ({ path }, ctx) =>
      mock.query('getModerationCase', path.caseId, { caseId: path.caseId }, ctx, variants.getModerationCase, () => {
        return detailOf(path.caseId);
      }),
    actOnModerationCases: ({ body }, ctx) =>
      mock.mutation(
        'actOnModerationCases',
        { action: body.action, count: body.caseIds.length },
        ctx,
        variants.actOnModerationCases,
        () => {
          if (body.caseIds.length === 0) fail(MODERATION_ERRORS.noCases);
          if (body.action === 'suspend' && body.days === undefined) fail(MODERATION_ERRORS.daysRequired);
          const { details, reports, actor } = seed();
          const targets = body.caseIds.map(detailOf);
          for (const detail of targets) {
            const { status } = detail.case;
            if (
              status === 'actioned' ||
              status === 'dismissed' ||
              (status === 'escalated' && body.action === 'escalate')
            )
              fail(MODERATION_ERRORS.closed);
          }
          const now = mock.iso();
          const changed: ModerationCase[] = targets.map((detail) => {
            const next: ModerationCase = { ...detail.case, status: CASE_STATUS_AFTER[body.action] };
            details.set(next.id, {
              ...detail,
              case: next,
              actions: [
                ...detail.actions,
                {
                  id: mock.newId(),
                  action: body.action,
                  actorName: actor,
                  at: now,
                  days: body.action === 'suspend' ? (body.days ?? null) : null,
                  note: body.note,
                },
              ],
            });
            // The reporter's view of the same target follows the case.
            for (const [index, report] of reports.entries()) {
              if (!sameTarget(report.target, next.target)) continue;
              reports[index] = {
                ...report,
                status: REPORT_STATUS_OF[next.status],
                outcome: OUTCOME_AFTER[body.action],
                updatedAt: now,
              };
            }
            mock.workspace.record(AUDIT_OF[body.action], 'moderationCase', next.id, next.targetLabel);
            return next;
          });
          return { cases: changed };
        },
      ),
    // @gen:handlers
  };
};
