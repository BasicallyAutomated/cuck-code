/**
 * What needs a look across the fleet (ledger A3.26–A3.28): work waiting while a machine that could run it sits idle,
 * with every reason per idle machine (a pin, a missing capability, the idle gate, a held slot); urgent work waiting
 * behind lower-priority work, both jobs named; and work whose owner went away, with what happened to each.
 */
import { Badge, Card, DescriptionList, Heading, Inline, Stack, Text } from '@cuckcode/ui';
import { memo } from 'react';
import { useCopy } from '../../../copy/index.ts';
import { sameNames, type FleetBoard } from '../memo.ts';
import { blockerText, outcomeText, priorityText, timeOf } from './words.ts';

function OperationsView({ data }: { readonly data: FleetBoard }) {
  const t = useCopy();
  const labels = new Map(data.machines.map((machine) => [machine.id, machine.label]));
  const alarms = data.alarms ?? [];
  const inversions = data.inversions ?? [];
  const orphans = data.orphans ?? [];
  const quiet = alarms.length === 0 && inversions.length === 0 && orphans.length === 0;
  return (
    <Card>
      <Stack gap="3">
        <Heading level={2} size="md">
          {t('fleet.ops.title')}
        </Heading>
        {quiet ? (
          <Text size="sm" tone="subtle">
            {t('fleet.ops.none')}
          </Text>
        ) : null}
        {alarms.length === 0 ? null : (
          <Stack gap="2">
            <Heading level={3} size="sm">
              {t('fleet.ops.alarms.title')}
            </Heading>
            <DescriptionList
              layout="properties"
              label={t('fleet.ops.alarms.title')}
              items={alarms.map((alarm) => ({
                id: alarm.jobId,
                term: t('fleet.ops.alarms.item', { job: alarm.label, time: timeOf(alarm.since) }),
                details: (
                  <Stack gap="1">
                    {alarm.idle.map((verdict) => (
                      <Text key={verdict.machineId} size="sm">
                        {t('fleet.ops.alarms.idleOn', {
                          machine: verdict.label,
                          reasons: verdict.blockers.map((blocker) => blockerText(t, blocker, labels)).join('; '),
                        })}
                      </Text>
                    ))}
                    <Text size="sm" tone="subtle">
                      {alarm.spillsAt === null
                        ? t('fleet.ops.alarms.never')
                        : t('fleet.ops.alarms.spills', { time: timeOf(alarm.spillsAt) })}
                    </Text>
                  </Stack>
                ),
              }))}
            />
          </Stack>
        )}
        {inversions.length === 0 ? null : (
          <Stack gap="2">
            <Heading level={3} size="sm">
              {t('fleet.ops.inversions.title')}
            </Heading>
            <Stack as="ul" gap="1">
              {inversions.map((inversion) => (
                <li key={`${inversion.waiting.id}:${inversion.holder.id}`}>
                  <Inline gap="2" wrap>
                    <Badge tone="warning">{priorityText(t, inversion.waiting.priority)}</Badge>
                    <Text size="sm">
                      {t('fleet.ops.inversions.item', {
                        waiting: inversion.waiting.label,
                        waitingPriority: priorityText(t, inversion.waiting.priority),
                        machine: labels.get(inversion.machineId) ?? inversion.machineId,
                        holder: inversion.holder.label,
                        holderPriority: priorityText(t, inversion.holder.priority),
                      })}
                    </Text>
                  </Inline>
                </li>
              ))}
            </Stack>
          </Stack>
        )}
        {orphans.length === 0 ? null : (
          <Stack gap="2">
            <Heading level={3} size="sm">
              {t('fleet.ops.orphans.title')}
            </Heading>
            <DescriptionList
              layout="properties"
              label={t('fleet.ops.orphans.title')}
              items={orphans.map((orphan) => ({
                id: orphan.jobId,
                term: t('fleet.ops.orphans.item', {
                  job: orphan.label,
                  machine: labels.get(orphan.machineId) ?? orphan.machineId,
                }),
                details: (
                  <Stack gap="1">
                    <Inline gap="2" wrap>
                      <Badge tone={orphan.outcome === 'stop-failed' ? 'danger' : 'neutral'}>
                        {outcomeText(t, orphan)}
                      </Badge>
                      <Text size="sm" tone="subtle">
                        {orphan.serves === 'result' ? t('fleet.ops.orphans.result') : t('fleet.ops.orphans.serving')}
                      </Text>
                    </Inline>
                    {orphan.logRef === null ? null : (
                      <Text size="sm" tone="subtle">
                        {t('fleet.ops.orphans.log', { log: orphan.logRef })}
                      </Text>
                    )}
                  </Stack>
                ),
              }))}
            />
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

/** Re-renders when what needs a look changes, not when a gauge moves (../memo.ts). */
export const Operations = memo(
  OperationsView,
  (a, b) =>
    a.data.alarms === b.data.alarms &&
    a.data.inversions === b.data.inversions &&
    a.data.orphans === b.data.orphans &&
    sameNames(a.data.machines, b.data.machines),
);
