/** ReportStatusBadge — a report's status as a worded Badge; the tone follows the status (a registry). */
import { t } from '../../adapters/strings.ts';
import type { ReportStatusBadgeProps, ReportStatusName, Tone } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';

const TONE: Readonly<Record<ReportStatusName, Tone>> = {
  received: 'neutral',
  reviewing: 'accent',
  actioned: 'success',
  dismissed: 'neutral',
};

export function ReportStatusBadge({ status }: ReportStatusBadgeProps) {
  return (
    <span data-ui="report-status-badge" data-status={status}>
      <Badge tone={TONE[status]}>{t(`ui.moderation.reportStatus.${status}`)}</Badge>
    </span>
  );
}
