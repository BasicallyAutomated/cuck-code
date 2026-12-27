/** Lab › Models › Evaluations and Learned routing (A4b.10) in their four states against the in-process MockBackend. */
import { t } from '../../../src/copy/index.ts';
import { EvaluationsSection } from '../../../src/features/lab/views/evaluations/EvaluationsSection.tsx';
import { LearnedRoutingSection } from '../../../src/features/lab/views/evaluations/LearnedRoutingSection.tsx';
import { describeScreenStates } from '../features/aiAccounts/screen-states.tsx';

const nameOf = (modelId: string): string => modelId;

function Evaluations() {
  return <EvaluationsSection nameOf={nameOf} />;
}

function Learned() {
  return <LearnedRoutingSection nameOf={nameOf} />;
}

describeScreenStates([
  {
    name: 'Lab › Models › Evaluations',
    Screen: Evaluations,
    region: t('lab.evaluations.regionLabel'),
    errorTitle: t('lab.evaluations.errorTitle'),
    emptyTitle: t('lab.evaluations.empty.title'),
    // Only the held model of the populated data offers it.
    populated: t('lab.evaluations.accept'),
  },
  {
    name: 'Lab › Models › Learned routing',
    Screen: Learned,
    region: t('lab.evaluations.learned.regionLabel'),
    errorTitle: t('lab.evaluations.learned.errorTitle'),
    emptyTitle: t('lab.evaluations.learned.empty.title'),
    populated: 'sonnet-medium',
  },
]);
