/** Manage: one card per experiment — status, rollout, owner — with a switch that turns its traffic on or off. */
import { useId } from 'react';
import type { LabExperiment, LabExperimentStatus, LabSnapshot } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Card,
  DescriptionList,
  EmptyState,
  Grid,
  Heading,
  Inline,
  Meter,
  Stack,
  StatusIndicator,
  Switch,
  Text,
  type Tone,
} from '@cuckcode/ui';
import { formatTime } from './format.ts';
import { LabSnapshotPanel } from './LabSnapshotPanel.tsx';
import { usePendingToggles, useToggleExperiment } from './use-lab.ts';

const STATUS_TONE: Readonly<Record<LabExperimentStatus, Tone>> = {
  draft: 'neutral',
  running: 'success',
  paused: 'warning',
  complete: 'accent',
};

export function ManageView({ snapshot }: { readonly snapshot: LabSnapshot }) {
  const t = useCopy();
  if (snapshot.experiments.length === 0) {
    return (
      <EmptyState icon="routeLab" title={t('lab.manage.empty.title')} description={t('lab.manage.empty.description')} />
    );
  }
  return (
    <Grid as="ul" minColumn="md" gap="4">
      {snapshot.experiments.map((experiment) => (
        <ExperimentCard key={experiment.id} experiment={experiment} />
      ))}
    </Grid>
  );
}

function ExperimentCard({ experiment }: { readonly experiment: LabExperiment }) {
  const t = useCopy();
  const titleId = useId();
  const toggle = useToggleExperiment();
  const pending = usePendingToggles();
  const enabled = pending.get(experiment.id) ?? experiment.enabled;
  return (
    <Card as="li" aria-labelledby={titleId}>
      <Stack gap="3">
        <Inline gap="3" align="start" justify="between" wrap>
          <Heading level={3} size="md" id={titleId}>
            {experiment.name}
          </Heading>
          <StatusIndicator tone={STATUS_TONE[experiment.status]}>
            {t(`lab.manage.status.${experiment.status}`)}
          </StatusIndicator>
        </Inline>
        <Text size="sm" tone="muted">
          {experiment.description}
        </Text>
        <Meter label={t('lab.manage.rollout')} value={experiment.rollout} max={1} format={{ kind: 'percent' }} />
        <DescriptionList
          items={[
            { id: 'owner', term: t('lab.manage.owner'), details: experiment.owner },
            {
              id: 'updated',
              term: t('lab.manage.updated'),
              details: (
                <Text as="time" dateTime={experiment.updatedAt}>
                  {formatTime(experiment.updatedAt)}
                </Text>
              ),
            },
          ]}
        />
        <Switch
          label={t('lab.manage.serving')}
          checked={enabled}
          onChange={(next) => {
            toggle.mutate({ id: experiment.id, enabled: next });
          }}
        />
      </Stack>
    </Card>
  );
}

/** The Experiments module's panel (was the Lab's Manage view). */
export function ExperimentsPanel() {
  const t = useCopy();
  return (
    <LabSnapshotPanel label={t('lab.regions.experiments')}>
      {(snapshot) => <ManageView snapshot={snapshot} />}
    </LabSnapshotPanel>
  );
}
