/**
 * The approvals inbox (`approvals.inbox`): the center opens from the shell, beside Notifications, with the pending
 * count, instead of from a tab. The rail shows it as a destination at its foot; compact (no rail) as a button in the
 * page header. Off (default): the Approvals tab carries the count instead (the feature's nav badge). The feature's
 * shell tool (FeatureShellTool, ./feature.ts), so it goes with the feature.
 */
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { t } from '../../copy/index.ts';
import { IconButton, NavItem } from '@cuckcode/ui';
import { approvalCountsQuery } from '../../app/approvals/queries.ts';
import { useApprovalsLive } from '../../app/approvals/use-decide.ts';
import { paths } from '../../app/route-paths.ts';
import type { FeatureShellToolProps } from '../../app/features/manifest.ts';
import { useServices } from '../../app/services.ts';

export function ApprovalsInboxTool({ placement, current = false }: FeatureShellToolProps) {
  const { api } = useServices();
  const navigate = useNavigate();
  useApprovalsLive();
  const count = useQuery(approvalCountsQuery(api)).data?.pending ?? 0;
  if (placement === 'rail') {
    return (
      <NavItem
        to={paths.route('approvals')}
        icon="routeApprovals"
        label={t('approvals.inbox.label')}
        current={current}
        placement="rail"
        badge={count}
      />
    );
  }
  return (
    <IconButton
      icon="routeApprovals"
      variant="ghost"
      label={t('approvals.inbox.open')}
      badge={count}
      onClick={() => {
        void navigate(paths.route('approvals'));
      }}
    />
  );
}

/** The shell tool's export (FeatureShellTool.load). */
export { ApprovalsInboxTool as Tool };
