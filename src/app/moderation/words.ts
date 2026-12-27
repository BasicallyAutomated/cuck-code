/**
 * The registry (config/moderation.ts) in the copy catalog's words: the reasons a target kind offers (ReasonPicker
 * options), a reason or a classifier category by id, a target kind, a report's outcome. An id the registry does not
 * know (a backend's own) reads as "Other".
 */
import {
  isReportReason,
  reasonNeedsDetails,
  reasonsFor,
  REPORT_REASONS,
  type ReportTargetKind,
} from '../../../config/moderation.ts';
import type { ReportOutcome } from '../../api/contract/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import type { ReportReasonOption } from '@cuckcode/ui';

/** The reasons offered for `kind`, in registry order. */
export function reasonOptions(kind: ReportTargetKind): readonly ReportReasonOption[] {
  return reasonsFor(kind).map((reason) => ({
    id: reason.id,
    label: t(`moderation.reasons.${reason.id}.label`),
    description: t(`moderation.reasons.${reason.id}.description`),
  }));
}

/** The reason ids whose details are required. */
export const DETAILS_REQUIRED: readonly string[] = REPORT_REASONS.filter((reason) => reasonNeedsDetails(reason.id)).map(
  (reason) => reason.id,
);

/** A reason (or a classifier category) in words. */
export function reasonWords(id: string): CopyText {
  return isReportReason(id) ? t(`moderation.reasons.${id}.label`) : t('moderation.otherCategory');
}

export const targetWords = (kind: ReportTargetKind): CopyText => t(`moderation.targets.${kind}`);

export const outcomeWords = (outcome: ReportOutcome): CopyText => t(`moderation.outcomes.${outcome}`);
