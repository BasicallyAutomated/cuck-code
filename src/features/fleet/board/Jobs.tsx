/**
 * What runs on a machine (ledger A3.11): each job with its containment, its memory against its request, whether
 * the pressure ladder froze it, a link to its session, and Stop for whoever may set the reservation (the board is
 * theirs today). Full (an SSH shell) is marked monitor-only: counted, watched, never capped.
 */
import { Badge, Button, formatBytes, Heading, Inline, Link, Stack, Text, useConfirm } from '@cuckcode/ui';
import type { FleetJob, FleetMachine } from '../../../api/contract/index.ts';
import { formatCount } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { sessionHref } from './links.ts';
import { useBoardControls } from './mutations.ts';

export function Jobs({ machine }: { readonly machine: FleetMachine }) {
  const t = useCopy();
  const confirm = useConfirm();
  const { stop } = useBoardControls(machine.id);
  const usage = (job: FleetJob) =>
    job.memoryBytes === null
      ? t('fleet.jobs.request', {
          memory: formatBytes(job.request.memoryBytes),
          cores: formatCount(job.request.cores),
        })
      : t('fleet.jobs.measured', {
          memory: formatBytes(job.memoryBytes),
          request: formatBytes(job.request.memoryBytes),
        });
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('fleet.jobs.title')}
      </Heading>
      {machine.jobs.length === 0 ? (
        <Text size="sm" tone="subtle">
          {t('fleet.jobs.none')}
        </Text>
      ) : (
        <Stack as="ul" gap="2">
          {machine.jobs.map((job) => {
            const href = sessionHref(job);
            return (
              <li key={job.id} data-fleet-job={job.id}>
                <Stack gap="1">
                  <Inline gap="2" wrap>
                    <Text weight="semibold">{job.label}</Text>
                    <Badge tone={job.containment === 'full' ? 'warning' : 'neutral'}>
                      {t(`fleet.board.containment.${job.containment}`)}
                    </Badge>
                    <Badge tone="neutral">{t(`fleet.priority.${job.priority}`)}</Badge>
                    {job.frozen ? <Badge tone="warning">{t('fleet.board.frozen')}</Badge> : null}
                  </Inline>
                  <Text size="sm" tone="subtle">
                    {usage(job)}
                  </Text>
                  <Inline gap="2" wrap>
                    {href === null ? null : <Link to={href}>{t('fleet.board.openSession')}</Link>}
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={stop.isPending && stop.variables === job.id}
                      onClick={() => {
                        void (async () => {
                          const yes = await confirm({
                            title: t('fleet.board.stopConfirmTitle', { job: job.label }),
                            description: t('fleet.board.stopConfirmBody'),
                            confirmLabel: t('fleet.board.stop', { job: job.label }),
                            tone: 'danger',
                          });
                          if (yes) stop.mutate(job.id);
                        })();
                      }}
                    >
                      {t('fleet.board.stop', { job: job.label })}
                    </Button>
                  </Inline>
                </Stack>
              </li>
            );
          })}
        </Stack>
      )}
      {machine.jobs.some((job) => job.containment === 'full') ? (
        <Text size="sm" tone="subtle">
          {t('fleet.board.enforcement.fullNote')}
        </Text>
      ) : null}
    </Stack>
  );
}
