/**
 * One machine's details on the Machines page (worker tunnel contract § 11.2), beside the list on wide screens and
 * alone with Back on a phone: its name, the state chip, how it is connected and what that means, its own badges and
 * facts; then its access (how far this app may use it, for each of the machine's connections the person manages:
 * ../machines/MachineAccess.tsx); then the machine it is (its other connections, hardware); then the fleet board's
 * part (memory, running, waiting, history, notes, schedule, controls) when the board reports it; then the paired
 * machine's part (opt-in, leases with Stop, revoke, commands, terminal, SSH details, working trees, memory). This
 * machine (the one the app runs on) has no paired entry (2026-11-30): its Access says what decides instead of a level, and its terminal (a shell where the app runs,
 * server/features/machines/host-terminal.ts) and working trees stand in for that part.
 *
 * Accounts phase 5: for someone who is not one of this app's admins (`admin` false: a machine assigned to them) the
 * details hold nothing an admin decides: no Access (its level stays in the header's facts), no opt-in, kill switch
 * nor revoke; what they use it for (leases, commands, its terminal, its working trees, what the assistant remembers)
 * stays. An admin, where the build has people, gets the machine's People after its Access: who it is assigned to,
 * Assign to… and Unassign (../machines/MachineHolders.tsx). That section and its picker are their own chunk, loaded
 * only for an admin when a machine's details open: the page (everyone's, a holder's too) never carries them.
 */
import { Card, Heading, Inline, Spinner, Stack, Text } from '@cuckcode/ui';
import { lazy, Suspense, useId } from 'react';
import { HUB_DEVICE_ID } from '../../../api/contract/index.ts';
import { ACCOUNTS_ON } from '../../../app/shell/account/account-choice.ts';
import { useCopy } from '../../../copy/index.ts';
import { ConnectionBadge, StateChips } from '../list/MachineList.tsx';
import { useIsSwarmPeer } from '../list/use-is-swarm-peer.ts';
import type { MachineRow } from '../list/merge.ts';
import { capacityText, routeSentences } from '../list/words.ts';
import {
  DeviceTrees,
  MachineAccess,
  MachineBadges,
  MachineCommandRules,
  MachineFacts,
  MachinePart,
} from '../machines/index.ts';
import { FleetPart } from './FleetPart.tsx';
import type { MachineDevice, MachineEntry } from '../../../api/contract/index.ts';
import { DeviceSection } from '../machines/DevicePart.tsx';
import { TerminalBox } from '../machines/TerminalBox.tsx';

/** A machine's People (accounts phase 5): an admin's alone, so its own chunk (its picker is the heavy part). */
const MachineHolders = lazy(() =>
  import('../machines/MachineHolders.tsx').then((module) => ({ default: module.MachineHolders })),
);

/** This machine's Access: it has no level of its own; each session's "How commands run" decides instead. */
function HostAccess() {
  const t = useCopy();
  const headingId = useId();
  return (
    <Stack gap="1" as="section" aria-labelledby={headingId}>
      <Heading level={3} size="sm" id={headingId}>
        {t('machines.access.title')}
      </Heading>
      <Text size="sm" tone="subtle">
        {t('machines.access.host')}
      </Text>
    </Stack>
  );
}

export function MachineDetail({
  row,
  historySince,
  devices = [],
  entries = [],
  admin = true,
}: {
  readonly row: MachineRow;
  readonly historySince: string;
  /** The machines the connections are, and every connection (the machine's section names its other connections). */
  readonly devices?: readonly MachineDevice[];
  readonly entries?: readonly MachineEntry[];
  /** One of this app's admins (default), or someone a machine is assigned to: none of an admin's controls. */
  readonly admin?: boolean;
}) {
  const t = useCopy();
  const { entry, fleet } = row;
  const titleId = useId();
  const swarmPeer = useIsSwarmPeer(row);
  return (
    <Card as="section" aria-labelledby={titleId}>
      <Stack gap="4">
        <Stack gap="2">
          <Heading level={2} size="md" id={titleId}>
            {row.name}
          </Heading>
          <Inline gap="2" wrap>
            <StateChips row={row} />
            <ConnectionBadge row={row} />
            {entry === null ? null : <MachineBadges machine={entry} />}
          </Inline>
          {(swarmPeer ? [] : routeSentences(t, row)).map((sentence) => (
            <Text key={sentence} size="sm" tone="subtle">
              {sentence}
            </Text>
          ))}
          {entry === null ? null : <MachineFacts machine={entry} />}
        </Stack>
        {/* First, never under the board's part: how far this app may use each of the machine's connections. */}
        {entry === null || !admin ? null : <MachineAccess machine={entry} devices={devices} entries={entries} />}
        {/* An SSH machine's command rules: the built-in deny patterns, each one its owner's to turn off, and its own. */}
        {entry?.commandRules === undefined || !admin || !entry.canManage ? null : (
          <MachineCommandRules machine={entry} rules={entry.commandRules} />
        )}
        {/* Accounts phase 5: who it is assigned to (this app's admins assign machines to people). */}
        {entry === null || !admin || !ACCOUNTS_ON ? null : (
          <Suspense fallback={<Spinner label={t('machines.holders.regionLabel', { machine: entry.name })} />}>
            <MachineHolders machine={entry} />
          </Suspense>
        )}
        {entry === null && row.thisMachine ? <HostAccess /> : null}
        {entry === null || devices.length === 0 ? null : (
          <DeviceSection entry={entry} devices={devices} entries={entries} />
        )}
        {fleet === null ? (
          <Text size="sm" tone="subtle">
            {capacityText(t, row)}
          </Text>
        ) : (
          <FleetPart machine={fleet} historySince={historySince} />
        )}
        {entry !== null ? (
          <MachinePart machine={entry} admin={admin} />
        ) : row.thisMachine ? (
          // Its own shell, then (devices D8) its working trees, listed and wiped here like a paired one's.
          <Stack gap="4">
            <TerminalBox machine={{ id: HUB_DEVICE_ID, name: row.name }} host />
            <DeviceTrees machineId={HUB_DEVICE_ID} deviceName={row.name} />
          </Stack>
        ) : null}
      </Stack>
    </Card>
  );
}
