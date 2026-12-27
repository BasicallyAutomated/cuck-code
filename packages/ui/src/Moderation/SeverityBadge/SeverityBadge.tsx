/** SeverityBadge — a case's severity as a worded Badge whose tone rises with it (a registry). */
import { t } from '../../adapters/strings.ts';
import type { ModerationSeverity, SeverityBadgeProps, Tone } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';

const TONE: Readonly<Record<ModerationSeverity, Tone>> = {
  low: 'neutral',
  medium: 'accent',
  high: 'warning',
  critical: 'danger',
};

export function SeverityBadge({ severity }: SeverityBadgeProps) {
  return (
    <span data-ui="severity-badge" data-severity={severity}>
      <Badge tone={TONE[severity]}>{t(`ui.moderation.severity.${severity}`)}</Badge>
    </span>
  );
}
