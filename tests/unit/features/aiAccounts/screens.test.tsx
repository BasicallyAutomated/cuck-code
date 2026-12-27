/**
 * The AI account screens in their four states (loading, error, empty, populated) against the in-process MockBackend:
 * My AI accounts and the organisation's accounts (one component). Lab › Models: tests/unit/features/lab/models.test.tsx.
 */
import { AccountsPanel } from '../../../../src/app/ai-accounts/AccountsPanel.tsx';
import { t } from '../../../../src/copy/index.ts';
import { describeScreenStates } from './screen-states.tsx';

describeScreenStates([
  {
    name: 'the organisation’s accounts',
    Screen: () => <AccountsPanel scope="organization" />,
    region: t('aiAccounts.accounts.regionLabel'),
    errorTitle: t('aiAccounts.accounts.errorTitle'),
    emptyTitle: t('aiAccounts.accounts.empty.title'),
    populated: 'Precision API key',
  },
  {
    name: 'my AI accounts',
    Screen: () => <AccountsPanel scope="person" />,
    region: t('aiAccounts.accounts.regionLabel'),
    errorTitle: t('aiAccounts.accounts.errorTitle'),
    emptyTitle: t('aiAccounts.accounts.empty.title'),
    populated: 'Personal Fireworks',
  },
]);
