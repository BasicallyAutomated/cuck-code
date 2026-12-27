/** Settings › My AI accounts: the person's own keys and pool (a settings section; the workbench module `myAccounts`). */
import { Stack } from '@cuckcode/ui';
import { AccountsPanel } from './AccountsPanel.tsx';
import { ModelListingSection } from './ModelListing.tsx';

/** The keys, then where the models they can use come from. */
function MyAccounts() {
  return (
    <Stack gap="8">
      <AccountsPanel scope="person" />
      <ModelListingSection />
    </Stack>
  );
}

export function Component() {
  return <MyAccounts />;
}

export function MyAccountsPanel() {
  return <MyAccounts />;
}
