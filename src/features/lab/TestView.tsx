/** Test: one card per suite — its last run (pass/fail counts, a passing meter, every case's result) and a Run button. */
import { useId } from 'react';
import type { LabCaseStatus, LabSnapshot, LabSuite } from '../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Badge,
  Button,
  Card,
  Disclosure,
  EmptyState,
  Heading,
  Inline,
  Meter,
  Stack,
  StatusIndicator,
  Text,
  type Tone,
} from '@cuckcode/ui';
import { formatMs, formatTime } from './format.ts';
import styles from './lab.module.css';
import { LabSnapshotPanel } from './LabSnapshotPanel.tsx';
import { useRunningSuites, useRunSuite } from './use-lab.ts';

const CASE_TONE: Readonly<Record<LabCaseStatus, Tone>> = { passed: 'success', failed: 'danger', skipped: 'neutral' };

export function TestView({ snapshot }: { readonly snapshot: LabSnapshot }) {
  const t = useCopy();
  if (snapshot.suites.length === 0) {
    return (
      <EmptyState icon="routeLab" title={t('lab.test.empty.title')} description={t('lab.test.empty.description')} />
    );
  }
  return (
    <Stack as="ul" gap="4">
      {snapshot.suites.map((suite) => (
        <SuiteCard key={suite.id} suite={suite} />
      ))}
    </Stack>
  );
}

function SuiteCard({ suite }: { readonly suite: LabSuite }) {
  const t = useCopy();
  const titleId = useId();
  const run = useRunSuite();
  const running = useRunningSuites().has(suite.id);
  const last = suite.lastRun;
  const tally = (status: LabCaseStatus): number => last?.cases.filter((result) => result.status === status).length ?? 0;
  const cases =
    pluralForm(suite.caseCount) === 'one'
      ? t('lab.test.cases.one', { count: formatCount(suite.caseCount) })
      : t('lab.test.cases.other', { count: formatCount(suite.caseCount) });

  return (
    <Card as="li" aria-labelledby={titleId}>
      <Stack gap="3">
        <div className={styles['suite-head']}>
          <Stack gap="0.5">
            <Heading level={3} size="md" id={titleId}>
              {suite.name}
            </Heading>
            <Text size="sm" tone="muted">
              {suite.description}
            </Text>
          </Stack>
          <Button
            variant="secondary"
            size="sm"
            icon="regenerate"
            loading={running}
            disabled={running}
            onClick={() => {
              run.mutate({ id: suite.id, name: suite.name });
            }}
          >
            {t('lab.test.run')}
          </Button>
        </div>
        <Text size="xs" tone="subtle">
          {cases}
          {' · '}
          {last === null
            ? t('lab.test.neverRun')
            : t('lab.test.lastRun', { time: formatTime(last.finishedAt), duration: formatMs(last.durationMs) })}
        </Text>
        {last === null ? null : (
          <Stack gap="3">
            <Inline gap="2" wrap>
              <Badge tone="success">{t('lab.test.results.passed', { count: formatCount(tally('passed')) })}</Badge>
              <Badge tone={tally('failed') > 0 ? 'danger' : 'neutral'}>
                {t('lab.test.results.failed', { count: formatCount(tally('failed')) })}
              </Badge>
              <Badge tone="neutral">{t('lab.test.results.skipped', { count: formatCount(tally('skipped')) })}</Badge>
            </Inline>
            <Meter label={t('lab.test.passing')} value={tally('passed')} max={last.cases.length} />
            <Disclosure showLabel={t('lab.test.showResults')} hideLabel={t('lab.test.hideResults')}>
              <ul className={styles['cases']}>
                {last.cases.map((result) => (
                  <li key={result.id} className={styles['case']}>
                    <span className={styles['case-head']}>
                      <StatusIndicator tone={CASE_TONE[result.status]}>{result.name}</StatusIndicator>
                      <Text size="xs" tone="subtle">
                        {t(`lab.test.caseStatus.${result.status}`)}
                        {' · '}
                        {formatMs(result.durationMs)}
                      </Text>
                    </span>
                    {result.message === undefined ? null : (
                      <Text size="xs" tone="muted">
                        {result.message}
                      </Text>
                    )}
                  </li>
                ))}
              </ul>
            </Disclosure>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

/** The Evals module's panel (was the Lab's Test view). */
export function EvalsPanel() {
  const t = useCopy();
  return (
    <LabSnapshotPanel label={t('lab.regions.evals')}>{(snapshot) => <TestView snapshot={snapshot} />}</LabSnapshotPanel>
  );
}
