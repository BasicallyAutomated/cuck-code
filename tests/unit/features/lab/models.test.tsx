/** Lab › Models (the catalogue) in its four states against the in-process MockBackend (the AI-account screen harness). */
import { t } from '../../../../src/copy/index.ts';
import { ModelsView } from '../../../../src/features/lab/models/ModelsView.tsx';
import { describeScreenStates } from '../aiAccounts/screen-states.tsx';

describeScreenStates([
  {
    name: 'Lab › Models (catalogue)',
    Screen: ModelsView,
    region: t('aiAccounts.models.regionLabel'),
    errorTitle: t('aiAccounts.models.errorTitle'),
    emptyTitle: t('aiAccounts.models.empty.title'),
    populated: 'Claude Sonnet',
  },
]);
