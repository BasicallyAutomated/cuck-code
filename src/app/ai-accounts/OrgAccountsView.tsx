/** Admin › AI accounts: the organisation's accounts and pool (managers only: the server enforces it) and the report. */
import { Stack } from '@cuckcode/ui';
import { AccountsPanel } from './AccountsPanel.tsx';
import { ReportView } from './ReportView.tsx';

export function OrgAccountsView() {
  return (
    <Stack gap="8">
      <AccountsPanel scope="organization" />
      <ReportView />
    </Stack>
  );
}
