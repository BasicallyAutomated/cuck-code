/**
 * TestRunCard — a test run the agent started (a `test_run` part; props: ../../types.ts). A PartCard with the test
 * command in the mono face and the run's status in words, then TestResults with the failures only (the part carries
 * no suites): the summary line, and each failing test with its message and location (opened with `onOpenLocation`).
 * While it runs without a failure yet, only the summary line (not "No failures", which would read as a verdict). A run
 * has no actions of its own.
 */
import { t } from '../../adapters/strings.ts';
import type { TestRunPart } from '../../contract/app-contract.generated.ts';
import type { TestRunCardProps, Tone } from '../../types.ts';
import { PartCard } from '../PartCard/PartCard.tsx';
import { TestResults } from '../TestResults/TestResults.tsx';
import { TestSummaryLine } from '../TestResults/TestSummaryLine.tsx';

const TONES: Readonly<Record<TestRunPart['status'], Tone>> = {
  running: 'accent',
  passed: 'success',
  failed: 'danger',
  error: 'danger',
  cancelled: 'neutral',
  timed_out: 'warning',
};

export function TestRunCard({ part, onOpenLocation }: TestRunCardProps) {
  return (
    <PartCard
      icon="test"
      kind={t('ui.code.parts.kind.test_run')}
      subject={part.command}
      mono
      status={{ tone: TONES[part.status], label: t(`ui.code.parts.testRun.status.${part.status}`) }}
    >
      {part.status === 'running' && part.failures.length === 0 ? (
        <TestSummaryLine status={part.status} summary={part.summary} />
      ) : (
        <TestResults
          label={t('ui.code.parts.testRun.failures')}
          status={part.status}
          summary={part.summary}
          failures={part.failures}
          {...(onOpenLocation === undefined ? {} : { onOpenLocation })}
        />
      )}
    </PartCard>
  );
}
