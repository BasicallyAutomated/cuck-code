/**
 * The ONE Machines list (worker tunnel contract § 11.2): every machine the person may use, this machine first, then
 * the connected ones, then by name. Each row is a card (stacked on phones, never a table): the name (the button that
 * opens its details), the state chip (Online / Busy / Offline) with the fleet's warning beside it, how it is
 * connected, the caller's level, its capacity when known and its open leases: facts each led by its icon and spaced
 * apart, so a phone's wrapped line never ends in a dot.
 *
 * Accounts phase 5 (2026-12-06): once an AutoHUB agent is listed, the list
 * is in groups (./groups.ts): "This {appName}" (this machine, paired workers, SSH machines) first, then a heading per
 * AutoHUB deployment, with its count of machines, and under it a heading per business its directory names ("No
 * business" for the rest). A machine (device) goes where its first agent connection does, whole. The list stays one
 * list of machines (the headings start their group's first item), so every machine is still one item of it.
 */
import { Badge, Heading, ItemCard, SectionHeader, Stack, type MetaItem } from '@cuckcode/ui';
import type { ReactNode } from 'react';
import { pluralForm } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { SwarmPeerTag } from '../board/index.ts';
import { levelText } from '../machines/words.ts';
import { devicePlace, grouped, placeOf, type GroupStart, type HubPlace, type Placed } from './groups.ts';
import type { MachineRow, RowAlert, RowState } from './merge.ts';
import { useIsSwarmPeer } from './use-is-swarm-peer.ts';
import { capacityText, leasesText, routeBadge, routeSentences } from './words.ts';
import type { MachineDevice } from '../../../api/contract/index.ts';
import { DeviceHeading } from '../machines/DevicePart.tsx';
import styles from '../fleet.module.css';

const STATE_TONE = {
  online: 'success',
  busy: 'accent',
  offline: 'neutral',
} as const satisfies Record<RowState, 'success' | 'accent' | 'neutral'>;

/** The state chip and the fleet's warning, the same in a row and in the details' header. */
export function StateChips({ row }: { readonly row: MachineRow }) {
  const t = useCopy();
  return (
    <>
      <Badge tone={STATE_TONE[row.state]}>{t(`fleet.state.${row.state}`)}</Badge>
      {row.alert === null ? null : <AlertChip alert={row.alert} />}
    </>
  );
}

function AlertChip({ alert }: { readonly alert: RowAlert }) {
  const t = useCopy();
  return <Badge tone="warning">{t(`fleet.state.${alert}`)}</Badge>;
}

/**
 * How it is connected: one neutral badge (the state chip carries the colour). This machine shows none: its name says
 * it already ("This machine"), and its details say {appName} runs here. A swarm peer shows none either.
 */
export function ConnectionBadge({ row }: { readonly row: MachineRow }) {
  const t = useCopy();
  const swarmPeer = useIsSwarmPeer(row);
  if (row.connection?.route === 'host' || swarmPeer) return null;
  return <Badge tone="neutral">{routeBadge(t, row)}</Badge>;
}

/** A row's title level: 2 in an ungrouped list, under its group's heading (and its business's) when grouped. */
type RowLevel = 2 | 3 | 4;

function MachineListRow({
  row,
  selected,
  onOpen,
  as = 'li',
  level = 2,
}: {
  readonly row: MachineRow;
  readonly selected: boolean;
  readonly onOpen: (id: string) => void;
  /** `div` inside an item that starts a group (the item holds the group's headings first). */
  readonly as?: 'li' | 'div';
  readonly level?: RowLevel;
}) {
  const t = useCopy();
  const leases = leasesText(t, row);
  // Offline, the state chip says so already: the row says when and how it last connected instead of a badge.
  const offline = row.connection === null;
  const meta: MetaItem[] = [
    ...(offline
      ? routeSentences(t, row).map((label, index) => ({ id: `last-${String(index)}`, icon: 'history' as const, label }))
      : []),
    ...(row.entry === null
      ? []
      : [
          {
            id: 'level',
            icon: 'permission' as const,
            label: t('machines.level.label', { level: levelText(row.entry.level) }),
          },
        ]),
    { id: 'capacity', icon: 'routeDashboard', label: capacityText(t, row) },
    ...(leases === null ? [] : [{ id: 'leases', icon: 'run' as const, label: leases }]),
  ];
  return (
    <ItemCard
      as={as}
      layout="inline"
      variant={selected ? 'raised' : 'outline'}
      headingLevel={level}
      title={row.name}
      openLabel={selected ? t('fleet.list.shown') : t('fleet.list.open')}
      onOpen={() => {
        onOpen(row.id);
      }}
      badges={
        <>
          <StateChips row={row} />
          {offline ? null : <ConnectionBadge row={row} />}
          <SwarmPeerTag machineId={row.id} />
        </>
      }
      meta={meta}
      metaSeparator="none"
    />
  );
}

/** An item that starts a group: its headings over it, and air above it (but at the list's top). */
const GROUP_START = [styles['machine'], styles['group-start']].join(' ');

/** One item of the list: a connection on its own, or a machine (device) with its connections and guests. */
type Item =
  { readonly kind: 'row'; readonly row: MachineRow } | { readonly kind: 'device'; readonly device: MachineDevice };

/** The headings a group's first item starts with: its deployment's (with its count of machines), its business's. */
function GroupHeadings({
  start,
  place,
  count,
}: {
  readonly start: GroupStart;
  readonly place: HubPlace | null;
  readonly count: number;
}) {
  const t = useCopy();
  return (
    <>
      {start.deployment ? (
        <SectionHeader
          level={2}
          title={
            place === null
              ? t('fleet.groups.thisApp')
              : place.hubName === null
                ? t('fleet.groups.hubUnnamed')
                : t('fleet.groups.hub', { name: place.hubName })
          }
          count={count}
          countLabel={t(`fleet.groups.count.${pluralForm(count)}`, { count })}
        />
      ) : null}
      {start.business && place !== null ? (
        <Heading level={3} size="sm">
          {place.businessName === null
            ? t('fleet.groups.noBusiness')
            : t('fleet.groups.business', { name: place.businessName })}
        </Heading>
      ) : null}
    </>
  );
}

export function MachineList({
  rows,
  selectedId,
  onOpen,
  devices = [],
}: {
  readonly rows: readonly MachineRow[];
  readonly selectedId: string | null;
  readonly onOpen: (id: string) => void;
  /** The machines these connections are (2026-11-28): each one's connections under it, VMs under their host. */
  readonly devices?: readonly MachineDevice[];
}) {
  const t = useCopy();
  const known = new Set(devices.map((device) => device.id));
  const rowsOf = (deviceId: string): MachineRow[] => rows.filter((row) => row.entry?.deviceId === deviceId);
  const loose = rows.filter((row) => row.entry?.deviceId === undefined || !known.has(row.entry.deviceId));
  const hostOf = (device: MachineDevice): string | null =>
    device.runsOn !== null && known.has(device.runsOn) ? device.runsOn : null;
  // A machine stands where its first connection would (this machine, then connected, then by name: the rows'
  // order); a machine with none goes after them, by name.
  const rank = (device: MachineDevice): number => {
    const at = rows.findIndex((row) => row.entry?.deviceId === device.id);
    return at === -1 ? rows.length : at;
  };
  const ordered = (list: readonly MachineDevice[]): MachineDevice[] =>
    [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const row = (one: MachineRow, level: RowLevel) => (
    <MachineListRow key={one.id} row={one} selected={one.id === selectedId} onOpen={onOpen} level={level} />
  );
  const machine = (device: MachineDevice, depth: number, level: RowLevel, headings: ReactNode = null) => {
    const guests = depth < 8 ? ordered(devices.filter((other) => hostOf(other) === device.id)) : [];
    const own = rowsOf(device.id);
    // One connection of the machine's own name and nothing on it: its row says it all (no name said twice).
    const lone = own[0];
    if (lone !== undefined && own.length === 1 && guests.length === 0 && lone.name === device.name)
      return headings === null ? (
        row(lone, level)
      ) : (
        <li key={lone.id} className={GROUP_START}>
          <Stack gap="2">
            {headings}
            <MachineListRow row={lone} selected={lone.id === selectedId} onOpen={onOpen} as="div" level={level} />
          </Stack>
        </li>
      );
    return (
      <li key={device.id} className={headings === null ? styles['machine'] : GROUP_START}>
        <Stack gap="2">
          {headings}
          <DeviceHeading device={device} devices={devices} />
          {own.length === 0 && guests.length === 0 ? null : (
            <div className={styles['nested']}>
              <Stack as="ul" gap="2" aria-label={t('machines.device.connectionsOf', { name: device.name })}>
                {own.map((each) => row(each, level))}
                {guests.map((guest) => machine(guest, depth + 1, level))}
              </Stack>
            </div>
          )}
        </Stack>
      </li>
    );
  };
  const items: Item[] =
    devices.length === 0
      ? rows.map((each) => ({ kind: 'row', row: each }))
      : [
          ...loose.map((each): Item => ({ kind: 'row', row: each })),
          ...ordered(devices.filter((device) => hostOf(device) === null)).map((device): Item => ({
            kind: 'device',
            device,
          })),
        ];
  const groups = grouped<Item>(
    items.map((item): Placed<Item> => ({
      item,
      place: item.kind === 'row' ? placeOf(item.row) : devicePlace(item.device, devices, rows),
    })),
  );
  const gap = devices.length === 0 ? '2' : '3';
  if (groups === null)
    return (
      <Stack as="ul" gap={gap} aria-label={t('fleet.list.label')}>
        {items.map((item) => (item.kind === 'row' ? row(item.row, 2) : machine(item.device, 0, 2)))}
      </Stack>
    );
  // How many machines each deployment's heading counts (this app's own: under the null link).
  const counts = new Map<string | null, number>();
  for (const { place } of groups) counts.set(place?.linkId ?? null, (counts.get(place?.linkId ?? null) ?? 0) + 1);
  const businesses = new Set(
    groups.flatMap(({ place, business }) => (business && place !== null ? [place.linkId] : [])),
  );
  return (
    <Stack as="ul" gap={gap} aria-label={t('fleet.list.label')}>
      {groups.map((placed) => {
        const { item, place } = placed;
        const level: RowLevel = place !== null && businesses.has(place.linkId) ? 4 : 3;
        const starts = placed.deployment || placed.business;
        const headings = starts ? (
          <GroupHeadings start={placed} place={place} count={counts.get(place?.linkId ?? null) ?? 0} />
        ) : null;
        if (item.kind === 'device') return machine(item.device, 0, level, headings);
        if (headings === null) return row(item.row, level);
        return (
          <li key={item.row.id} className={GROUP_START}>
            <Stack gap="2">
              {headings}
              <MachineListRow
                row={item.row}
                selected={item.row.id === selectedId}
                onOpen={onOpen}
                as="div"
                level={level}
              />
            </Stack>
          </li>
        );
      })}
    </Stack>
  );
}
