/**
 * What a policy change would move, from the server's dry run (nothing has been applied): jobs that keep running or now
 * ask first, and jobs waiting that would go elsewhere, wait, or be unblocked.
 */
import { Heading, Stack, Text } from '@cuckcode/ui';
import type { FleetPolicyDryRun } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { waitText } from '../reasons.ts';

export function DryRunView(props: {
  readonly dryRun: FleetPolicyDryRun;
  readonly labels: ReadonlyMap<string, string>;
}) {
  const t = useCopy();
  const name = (id: string): string => props.labels.get(id) ?? id;
  const { running, queued } = props.dryRun;
  return (
    <Stack gap="2" aria-live="polite">
      <Heading level={3} size="sm">
        {t('fleetPolicy.dryRun.title')}
      </Heading>
      {running.length === 0 && queued.length === 0 ? (
        <Text size="sm">{t('fleetPolicy.dryRun.nothing')}</Text>
      ) : (
        <Stack as="ul" gap="1">
          {running.map((job) => {
            const asks = job.effects.includes('now-asks');
            const stays = job.effects.includes('keeps-running');
            const values = { job: job.label, machine: name(job.machineId) };
            return (
              <li key={`run-${job.jobId}`}>
                <Text size="sm">
                  {asks && stays
                    ? t('fleetPolicy.dryRun.running.both', values)
                    : asks
                      ? t('fleetPolicy.dryRun.running.nowAsks', values)
                      : t('fleetPolicy.dryRun.running.keepsRunning', values)}
                </Text>
              </li>
            );
          })}
          {queued.map((job) => {
            const from = job.before[0] === undefined ? t('fleetPolicy.dryRun.anywhere') : name(job.before[0]);
            const to = job.after[0] === undefined ? t('fleetPolicy.dryRun.anywhere') : name(job.after[0]);
            return (
              <li key={`queue-${job.jobId}`}>
                <Text size="sm">
                  {job.effect === 'moves'
                    ? t('fleetPolicy.dryRun.queued.moves', { job: job.label, from, to })
                    : job.effect === 'unblocked'
                      ? t('fleetPolicy.dryRun.queued.unblocked', { job: job.label, to })
                      : t('fleetPolicy.dryRun.queued.waits', {
                          job: job.label,
                          reason: job.reason === null ? '' : waitText(t, job.reason),
                        })}
                </Text>
              </li>
            );
          })}
        </Stack>
      )}
      <Text size="sm" tone="subtle">
        {t('fleetPolicy.dryRun.notApplied')}
      </Text>
    </Stack>
  );
}
