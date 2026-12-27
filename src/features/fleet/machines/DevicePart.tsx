/**
 * Machines as devices on the Machines page (2026-11-28, and VMs organised under the machine they run on).
 * `DeviceSection` is the machine a connection is, in that connection's details: what it is, what it runs on, its
 * hardware and its other connections, with Edit, Measure hardware, "same machine as" and Separate. `EditDeviceDialog`
 * edits what a machine is; `DeviceHeading` is a machine's line in the list, above its connections.
 */
import { Badge, Button, FormDialog, Inline, Select, Stack, Text, TextField } from '@cuckcode/ui';
import { useState } from 'react';
import type { MachineDevice, MachineDeviceKind, MachineEntry, MachineHardware } from '../../../api/contract/index.ts';
import { MACHINE_DEVICE_KINDS } from '../../../api/contract/index.ts';
import { LOCALE, useCopy } from '../../../copy/index.ts';
import styles from '../fleet.module.css';
import { useMachineDevices } from './use-machines.ts';

const timeFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });

/** The machine's lines of hardware, each a sentence (none when nothing is known). */
function hardwareLines(t: ReturnType<typeof useCopy>, hardware: MachineHardware): string[] {
  const lines: string[] = [];
  if (hardware.cpu !== null) lines.push(String(t('machines.device.hardware.cpu', { value: hardware.cpu })));
  if (hardware.cores !== null && hardware.threads !== null)
    lines.push(
      String(t('machines.device.hardware.cores', { cores: String(hardware.cores), threads: String(hardware.threads) })),
    );
  else if (hardware.threads !== null)
    lines.push(String(t('machines.device.hardware.threads', { threads: String(hardware.threads) })));
  if (hardware.memoryGiB !== null)
    lines.push(String(t('machines.device.hardware.memory', { gib: String(hardware.memoryGiB) })));
  if (hardware.gpus.length > 0)
    lines.push(String(t('machines.device.hardware.gpus', { value: hardware.gpus.join(', ') })));
  if (hardware.storage.length > 0)
    lines.push(String(t('machines.device.hardware.storage', { value: hardware.storage.join(', ') })));
  if (hardware.os !== null) lines.push(String(t('machines.device.hardware.os', { value: hardware.os })));
  return lines;
}

/** A machine in a picker, with its connections (two machines can share a name: after a Separate, say). */
function optionLabel(
  t: ReturnType<typeof useCopy>,
  device: MachineDevice,
  entries: readonly MachineEntry[],
): ReturnType<ReturnType<typeof useCopy>> {
  const names = device.routes.map((machineId) => entries.find((entry) => entry.id === machineId)?.name ?? machineId);
  return names.length === 0
    ? t('machines.device.option', { name: device.name })
    : t('machines.device.optionWith', { name: device.name, detail: names.join(', ') });
}

/** "Virtual machine · runs on metal01 as VM 104 · the app server". */
function deviceSummary(
  t: ReturnType<typeof useCopy>,
  device: MachineDevice,
  devices: readonly MachineDevice[],
): string {
  const host = devices.find((other) => other.id === device.runsOn);
  const parts = [
    device.kind === 'unknown' ? null : String(t(`machines.device.kind.${device.kind}`)),
    host === undefined
      ? null
      : device.guestId === null
        ? String(t('machines.device.runsOn', { name: host.name }))
        : String(t('machines.device.runsOnGuest', { name: host.name, guest: device.guestId })),
    device.role,
  ].filter((part): part is string => part !== null && part !== '');
  return parts.join(' · ');
}

/** A machine's line in the Machines list, above its connections: its name, what it is, and Edit. */
export function DeviceHeading({
  device,
  devices,
}: {
  readonly device: MachineDevice;
  readonly devices: readonly MachineDevice[];
}) {
  const t = useCopy();
  const [editing, setEditing] = useState(false);
  const summary = deviceSummary(t, device, devices);
  return (
    <Stack gap="1">
      <Inline gap="2" wrap align="center">
        <Text weight="semibold">{device.name}</Text>
        {device.routes.length === 0 ? <Badge tone="neutral">{t('machines.device.connectionsNone')}</Badge> : null}
        <span className={styles['device-edit']}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setEditing(true);
            }}
          >
            {t('machines.device.editTitle', { name: device.name })}
          </Button>
        </span>
      </Inline>
      {summary === '' ? null : (
        <Text size="sm" tone="subtle">
          {summary}
        </Text>
      )}
      {editing ? <EditDeviceDialog device={device} devices={devices} open onOpenChange={setEditing} /> : null}
    </Stack>
  );
}

/**
 * Edits what a machine is: its name, kind, what it runs on (and its id there) and its role. Mounted only while open,
 * so each opening starts from the machine as it is now (never what was typed and cancelled, or an older read).
 */
export function EditDeviceDialog({
  device,
  devices,
  open,
  onOpenChange,
}: {
  readonly device: MachineDevice;
  readonly devices: readonly MachineDevice[];
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { update } = useMachineDevices();
  const [name, setName] = useState(device.name);
  const [kind, setKind] = useState<MachineDeviceKind>(device.kind);
  const [runsOn, setRunsOn] = useState(device.runsOn ?? '');
  const [guestId, setGuestId] = useState(device.guestId ?? '');
  const [role, setRole] = useState(device.role ?? '');
  const hosts = devices.filter((other) => other.id !== device.id);
  const text = (value: string): string | null => (value.trim() === '' ? null : value.trim());
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('machines.device.editTitle', { name: device.name })}
      description={t('machines.device.editDescription')}
      submitLabel={t('machines.device.save')}
      pending={update.isPending}
      onSubmit={() => {
        if (name.trim() === '') return;
        update.mutate(
          {
            deviceId: device.id,
            body: { name: name.trim(), kind, runsOn: text(runsOn), guestId: text(guestId), role: text(role) },
          },
          {
            onSuccess: () => {
              onOpenChange(false);
            },
          },
        );
      }}
    >
      <Stack gap="3">
        <TextField
          id={`device-${device.id}-name`}
          label={t('machines.device.name')}
          value={name}
          onChange={setName}
          required
        />
        <Select<MachineDeviceKind>
          id={`device-${device.id}-kind`}
          label={t('machines.device.kindLabel')}
          value={kind}
          onChange={setKind}
          options={MACHINE_DEVICE_KINDS.map((value) => ({ value, label: t(`machines.device.kind.${value}`) }))}
        />
        <Select<string>
          id={`device-${device.id}-host`}
          label={t('machines.device.runsOnLabel')}
          value={runsOn}
          onChange={setRunsOn}
          options={[
            { value: '', label: t('machines.device.runsOnNone') },
            ...hosts.map((host) => ({ value: host.id, label: t('machines.device.option', { name: host.name }) })),
          ]}
        />
        {runsOn === '' ? null : (
          <TextField
            id={`device-${device.id}-guest`}
            label={t('machines.device.guestId')}
            value={guestId}
            onChange={setGuestId}
          />
        )}
        <TextField id={`device-${device.id}-role`} label={t('machines.device.role')} value={role} onChange={setRole} />
      </Stack>
    </FormDialog>
  );
}

/**
 * The machine a connection is, in that connection's details: what it is, what it runs on, its hardware and its other
 * connections; Edit, Measure hardware, "same machine as" (moves this connection there) and Separate.
 */
export function DeviceSection({
  entry,
  devices,
  entries,
}: {
  readonly entry: MachineEntry;
  readonly devices: readonly MachineDevice[];
  readonly entries: readonly MachineEntry[];
}) {
  const t = useCopy();
  const actions = useMachineDevices();
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState('');
  const device = devices.find((candidate) => candidate.id === entry.deviceId);
  if (device === undefined) return null;
  const summary = deviceSummary(t, device, devices);
  const others = device.routes
    .filter((machineId) => machineId !== entry.id)
    .map((machineId) => entries.find((other) => other.id === machineId)?.name ?? machineId);
  const elsewhere = devices.filter((candidate) => candidate.id !== device.id);
  const hardware = device.hardware === null ? [] : hardwareLines(t, device.hardware);
  return (
    <Stack gap="2" as="section" aria-label={t('machines.device.heading')}>
      <Text weight="semibold">{t('machines.device.title', { name: device.name })}</Text>
      {summary === '' ? null : <Text size="sm">{summary}</Text>}
      <Text size="sm" tone="subtle">
        {others.length === 0
          ? t('machines.device.onlyConnection')
          : t('machines.device.otherConnections', { list: others.join(', ') })}
      </Text>
      <Stack gap="1">
        <Text size="sm" weight="semibold">
          {t('machines.device.hardware.title')}
        </Text>
        {hardware.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('machines.device.hardware.none')}
          </Text>
        ) : (
          hardware.map((line) => (
            <Text key={line} size="sm">
              {line}
            </Text>
          ))
        )}
        {device.hardware === null ? null : (
          <Text size="sm" tone="subtle">
            {device.hardware.measuredAt === null
              ? t('machines.device.hardware.typed')
              : t('machines.device.hardware.measured', {
                  when: timeFormat.format(new Date(device.hardware.measuredAt)),
                })}
          </Text>
        )}
      </Stack>
      <Inline gap="2" wrap>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setEditing(true);
          }}
        >
          {t('machines.device.edit')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={actions.measure.isPending}
          onClick={() => {
            actions.measure.mutate(device.id);
          }}
        >
          {actions.measure.isPending ? t('machines.device.measuring') : t('machines.device.measure')}
        </Button>
        {device.routes.length > 1 ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={actions.separate.isPending}
            onClick={() => {
              actions.separate.mutate({ deviceId: device.id, machineId: entry.id });
            }}
          >
            {t('machines.device.separate')}
          </Button>
        ) : null}
      </Inline>
      {elsewhere.length === 0 ? null : (
        <Inline gap="2" wrap align="end">
          <Select<string>
            id={`device-move-${entry.id}`}
            label={t('machines.device.sameAs')}
            value={target}
            onChange={setTarget}
            options={[
              { value: '', label: t('machines.device.sameAsNone') },
              ...elsewhere.map((candidate) => ({
                value: candidate.id,
                label: optionLabel(t, candidate, entries),
              })),
            ]}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={target === '' || actions.join.isPending}
            onClick={() => {
              actions.join.mutate(
                { deviceId: target, machineId: entry.id },
                {
                  onSuccess: () => {
                    setTarget('');
                  },
                },
              );
            }}
          >
            {t('machines.device.move')}
          </Button>
        </Inline>
      )}
      {editing ? <EditDeviceDialog device={device} devices={devices} open onOpenChange={setEditing} /> : null}
    </Stack>
  );
}
