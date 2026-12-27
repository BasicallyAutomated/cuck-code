/** One machine in the policy panel: its tags, whether it works only while its person is away, and what it reported. */
import { Badge, Button, Card, Heading, Inline, Stack, Text } from '@cuckcode/ui';
import { useState } from 'react';
import type { FleetMachinePolicy } from '../../../api/contract/index.ts';
import { formatCount } from '../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { PolicyDialog } from './PolicyDialog.tsx';
import { capabilitiesLine, gpuLine, idleStateText } from './words.ts';

export function PolicyMachine(props: {
  readonly machine: FleetMachinePolicy;
  readonly machines: ReadonlyMap<string, string>;
  readonly knownTags: readonly string[];
}) {
  const t = useCopy();
  const { machine } = props;
  const [editing, setEditing] = useState(false);
  return (
    <Card as="li">
      <Stack gap="3">
        <Inline gap="2" align="center" wrap>
          <Heading level={3} size="md">
            {machine.label}
          </Heading>
          {machine.online ? null : <Badge tone="neutral">{t('fleetPolicy.machine.offline')}</Badge>}
          {machine.asks ? <Badge tone="warning">{t('fleetPolicy.machine.asks')}</Badge> : null}
          {machine.tags.includes('kiosk') ? <Badge tone="danger">{t('fleetPolicy.machine.kiosk')}</Badge> : null}
        </Inline>
        <Inline gap="2" wrap align="center">
          <Text size="sm" tone="subtle">
            {t('fleetPolicy.machine.tags')}
          </Text>
          {machine.tags.length === 0 ? (
            <Text size="sm">{t('fleetPolicy.machine.noTags')}</Text>
          ) : (
            machine.tags.map((tag) => (
              <Badge key={tag} tone="accent">
                {tag as CopyText}
              </Badge>
            ))
          )}
        </Inline>
        <Text size="sm">
          {machine.idleOnly
            ? t('fleetPolicy.idle.only', { minutes: formatCount(Math.round(machine.minIdleSeconds / 60)) })
            : t('fleetPolicy.idle.off')}
          {machine.idleOnly ? <> · {idleStateText(t, machine)}</> : null}
        </Text>
        {machine.capabilities === null ? (
          <Text size="sm" tone="subtle">
            {t('fleetPolicy.capabilities.none')}
          </Text>
        ) : (
          <Stack gap="1">
            <Text size="sm">{capabilitiesLine(t, machine.capabilities)}</Text>
            <Text size="sm" tone="subtle">
              {gpuLine(t, machine.capabilities)}
            </Text>
          </Stack>
        )}
        <Inline gap="2">
          <Button
            size="sm"
            variant="secondary"
            icon="edit"
            aria-label={t('fleetPolicy.machine.editLabel', { machine: machine.label })}
            onClick={() => {
              setEditing(true);
            }}
          >
            {t('fleetPolicy.machine.edit')}
          </Button>
        </Inline>
        {editing ? (
          <PolicyDialog
            machine={machine}
            machines={props.machines}
            knownTags={props.knownTags}
            open={editing}
            onOpenChange={setEditing}
          />
        ) : null}
      </Stack>
    </Card>
  );
}
