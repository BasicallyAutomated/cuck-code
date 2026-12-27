/**
 * A machine's access, first in its details on the Machines page (2026-11-29): how far this app may use it (local mode's
 * ceiling, L.8), for every connection to the machine the person manages, each its own select. One machine reached
 * three ways (its AutoHUB agent, SSH, a paired worker) lists all three, this connection first, each labelled with its
 * name and how it is reached, so the level is set from whichever connection's details are open. Before, the ceiling
 * sat at the end of a connection's own controls, under the machine's section and the fleet board's part (two screens
 * down for a connected worker), and the machine's line in the list (its only action Edit) had none.
 *
 * Lowering a level ends at once every lease above it (the server's rule, `PATCH /v1/machines/:id { ceiling }`); the
 * note under the heading says so. A connection with no ceiling (an older server) or one the person may only use shows
 * none here.
 */
import { Heading, Select, Stack, Text } from '@cuckcode/ui';
import { useId } from 'react';
import type { MachineAccessLevel, MachineDevice, MachineEntry } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { accessConnections, connectionVia } from './access.ts';
import { useMachineControls } from './use-machines.ts';
import { levelText } from './words.ts';

const CEILINGS: readonly MachineAccessLevel[] = ['none', 'sandbox', 'direct', 'full'];
/** The relay slots offered (the agent's own 16 among them); a machine's current value is added when it is another. */
const RELAY_SLOTS: readonly number[] = [4, 8, 16, 24, 32, 48, 64];

/**
 * An AutoHUB agent's relay slots: how many commands may go through AutoHUB to it at once (16 unless raised; a big
 * machine takes more). Past them a command waits for a free one. Shown where the hub takes the setting.
 */
function RelaySlots({ machine, slots }: { readonly machine: MachineEntry; readonly slots: number }) {
  const t = useCopy();
  const { setRelaySlots } = useMachineControls(machine.id);
  const values = RELAY_SLOTS.includes(slots) ? RELAY_SLOTS : [...RELAY_SLOTS, slots].sort((a, b) => a - b);
  return (
    <Select<string>
      label={t('machines.relaySlots.label')}
      description={t('machines.relaySlots.hint')}
      value={String(slots)}
      disabled={setRelaySlots.isPending}
      options={values.map((value) => ({
        value: String(value),
        label: t('machines.relaySlots.option', { count: value }),
      }))}
      onChange={(next) => {
        setRelaySlots.mutate(Number(next));
      }}
    />
  );
}

/** One connection's level: how far this app may use the machine through it. */
function Ceiling({
  machine,
  ceiling,
  label,
}: {
  readonly machine: MachineEntry;
  readonly ceiling: MachineAccessLevel;
  readonly label: CopyText;
}) {
  const t = useCopy();
  const { setCeiling } = useMachineControls(machine.id);
  return (
    <Select<MachineAccessLevel>
      label={label}
      description={t(`machines.ceiling.hint.${ceiling}`)}
      value={ceiling}
      disabled={setCeiling.isPending}
      options={CEILINGS.map((level) => ({ value: level, label: levelText(level) }))}
      onChange={(next) => {
        setCeiling.mutate(next);
      }}
    />
  );
}

export function MachineAccess({
  machine,
  devices = [],
  entries = [],
}: {
  readonly machine: MachineEntry;
  /** The machines the connections are, and every connection (the machine's other connections are listed too). */
  readonly devices?: readonly MachineDevice[];
  readonly entries?: readonly MachineEntry[];
}) {
  const t = useCopy();
  const headingId = useId();
  const connections = accessConnections(machine, devices, entries);
  const slots = machine.canManage ? machine.hub?.relaySlots : undefined;
  if (connections.length === 0 && slots === undefined) return null;
  const several = connections.length > 1;
  return (
    <Stack gap="3" as="section" aria-labelledby={headingId}>
      <Stack gap="1">
        <Heading level={3} size="sm" id={headingId}>
          {t('machines.access.title')}
        </Heading>
        <Text size="sm" tone="subtle">
          {several ? t('machines.access.noteSeveral') : t('machines.access.note')}
        </Text>
      </Stack>
      {connections.map((connection) => (
        <Ceiling
          key={connection.id}
          machine={connection}
          ceiling={connection.ceiling}
          label={
            several
              ? t('machines.access.labelFor', {
                  name: connection.name,
                  via: String(t(`machines.access.via.${connectionVia(connection)}`)),
                })
              : t('machines.ceiling.label')
          }
        />
      ))}
      {slots === undefined ? null : <RelaySlots machine={machine} slots={slots} />}
    </Stack>
  );
}
