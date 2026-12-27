/**
 * Jobs waiting for ANY machine (the multi-machine scheduler's queue; ledger A3.10/A3.11): each with its place in
 * line, the machine it is closest to and why it waits there.
 */
import { Badge, Card, DescriptionList, Heading, Inline, Stack, Text } from '@cuckcode/ui';
import { memo } from 'react';
import { formatCount } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { sameNames, type FleetBoard } from '../memo.ts';
import { waitText } from '../reasons.ts';

function WaitingView({ data }: { readonly data: FleetBoard }) {
  const t = useCopy();
  const labels = new Map(data.machines.map((machine) => [machine.id, machine.label]));
  return (
    <Card>
      <Stack gap="2">
        <Heading level={2} size="md">
          {t('fleet.board.waiting.title')}
        </Heading>
        {data.queue.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('fleet.board.waiting.none')}
          </Text>
        ) : (
          <DescriptionList
            layout="properties"
            label={t('fleet.board.waiting.title')}
            items={data.queue.map((job) => {
              const reason = waitText(t, job.reason);
              const machine = job.machineId === null ? undefined : labels.get(job.machineId);
              return {
                id: job.id,
                term: t('fleet.board.waiting.item', { position: formatCount(job.position), job: job.label }),
                details: (
                  <Inline gap="2" wrap>
                    <Text size="sm">
                      {machine === undefined
                        ? t('fleet.board.waiting.reasonNowhere', { reason })
                        : t('fleet.board.waiting.reasonAt', { machine, reason })}
                    </Text>
                    {job.gpu ? <Badge tone="neutral">{t('fleet.board.waiting.gpu')}</Badge> : null}
                  </Inline>
                ),
              };
            })}
          />
        )}
      </Stack>
    </Card>
  );
}

/** Re-renders when the queue or the machines' names change, not when a gauge moves (../memo.ts). */
export const Waiting = memo(
  WaitingView,
  (a, b) => a.data.queue === b.data.queue && sameNames(a.data.machines, b.data.machines),
);
