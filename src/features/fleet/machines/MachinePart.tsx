/**
 * A paired machine's own part of its details on the Machines page (under the header and the fleet board's part): the
 * badges and facts the header shows (whose it is, where it comes from, its platform or SSH details, the caller's level
 * and why), then what is using it now, and — for its owner or a server admin — the opt-in, the kill switch and
 * revoke. Its ceiling (local mode) is not here: it opens the details, with the machine's other connections' levels
 * (./MachineAccess.tsx). Anyone may end their own lease. The server decides every change; this only offers what
 * `canManage` allows.
 *
 * L.20: a machine from the linked AutoHUB (one of its agents) says so, shows its notes from AutoHUB (P.23), and has no
 * Revoke here (AutoHUB provides it); this app's own machine, also an agent, is the same one entry. Any machine the
 * caller may use takes one command at a time (./CommandBox.tsx): a tool call, or a shell over an agent's SSH.
 *
 * What the assistant remembers about the machine (its profile and notes, ./MachineMemory.tsx) shows to whoever may
 * use it.
 *
 * Its working trees (devices D8, ./DeviceTrees.tsx) with Wipe and "Wipe all on this device".
 *
 * An SSH machine (reached over plain SSH from this app, no pairing) shows its own part (./SshDetails.tsx): where it is,
 * its state and pinned key, Test, and re-pinning after a key change. Its opt-in, kill switch and revoke (and its
 * ceiling, in ./MachineAccess.tsx) are every machine's.
 *
 * Accounts phase 5: the opt-in, the kill switch and revoke are this app's admins' (`admin`); someone a machine is
 * assigned to sees none of them, even on one they paired themselves.
 */
import { Badge, Button, Heading, IconButton, Inline, Stack, Switch, Text, useConfirm, useToast } from '@cuckcode/ui';
import type { MachineEntry } from '../../../api/contract/index.ts';
import { formatCount } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { CommandBox } from './CommandBox.tsx';
import { DeviceTrees } from './DeviceTrees.tsx';
import { MachineMemory } from './MachineMemory.tsx';
import { SshDetails, SshStateBadge } from './SshDetails.tsx';
import { TerminalBox } from './TerminalBox.tsx';
import { useMachineControls } from './use-machines.ts';
import { levelText, reasonText } from './words.ts';

function Leases({ machine }: { readonly machine: MachineEntry }) {
  const t = useCopy();
  const { endLease } = useMachineControls(machine.id);
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('machines.leases.title')}
      </Heading>
      {machine.leases.length === 0 ? (
        <Text size="sm" tone="subtle">
          {t('machines.leases.none')}
        </Text>
      ) : (
        <Stack as="ul" gap="2">
          {machine.leases.map((lease) => (
            <Inline as="li" key={lease.id} gap="2" align="center" wrap>
              <Text size="sm">
                {t('machines.leases.item', {
                  purpose: lease.purpose,
                  level: levelText(lease.level),
                  root: lease.root,
                })}
              </Text>
              {lease.mine ? <Badge tone="accent">{t('machines.leases.yours')}</Badge> : null}
              <IconButton
                icon="stop"
                size="sm"
                variant="ghost"
                label={t('machines.leases.endLabel', { purpose: lease.purpose })}
                disabled={endLease.isPending && endLease.variables === lease.id}
                onClick={() => {
                  endLease.mutate(lease.id);
                }}
              />
            </Inline>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

/** P.23: an AutoHUB agent's notes, from AutoHUB's note store (changed on its device page there). */
function HubNotes({ machine }: { readonly machine: MachineEntry }) {
  const t = useCopy();
  const notes = machine.hub?.notes ?? [];
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('machines.hub.notesTitle')}
      </Heading>
      {notes.length === 0 ? (
        <Text size="sm" tone="subtle">
          {t('machines.hub.notesNone')}
        </Text>
      ) : (
        <Stack as="ul" gap="2">
          {notes.map((note) => (
            <Stack as="li" key={note.id} gap="1">
              <Text size="sm">{note.body}</Text>
              <Text size="sm" tone="subtle">
                {note.ai
                  ? t('machines.hub.noteByAi', { name: note.authorName })
                  : t('machines.hub.noteBy', { name: note.authorName })}
              </Text>
            </Stack>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

/** The machine's own badges for the details' header: whose it is, where it comes from, its opt-in, a GPU. */
export function MachineBadges({ machine }: { readonly machine: MachineEntry }) {
  const t = useCopy();
  return (
    <>
      {machine.mine ? <Badge tone="accent">{t('machines.badge.mine')}</Badge> : null}
      {/* Where it comes from, said quietly, like a business member's "From AutoHUB" and a holder's "Stockyard". */}
      {machine.hub === undefined ? null : <Badge tone="neutral">{t('machines.badge.fromHub')}</Badge>}
      {machine.ssh === undefined ? null : <SshStateBadge ssh={machine.ssh} />}
      {machine.isHubHost ? <Badge tone="neutral">{t('machines.badge.hub')}</Badge> : null}
      {machine.workerEnabled ? null : <Badge tone="warning">{t('machines.badge.off')}</Badge>}
      {machine.gpu ? <Badge tone="neutral">{t('machines.badge.gpu')}</Badge> : null}
    </>
  );
}

/** What the machine is (its platform, or where an SSH machine is), and the caller's level on it and why. */
export function MachineFacts({ machine }: { readonly machine: MachineEntry }) {
  const t = useCopy();
  return (
    <>
      {machine.ssh === undefined ? (
        <Text size="sm" tone="subtle">
          {t('machines.platform', { os: machine.os, arch: machine.arch, version: machine.toolHostVersion })}
        </Text>
      ) : (
        <SshDetails machine={machine} ssh={machine.ssh} />
      )}
      {/* A name like "localhost" says nothing; the assistant sees it as "<hostname> (<ip>)". A hint only. */}
      {['', 'localhost', 'localhost.localdomain'].includes(machine.name.trim().toLowerCase()) ? (
        <Text size="sm" tone="subtle">
          {t('machines.vagueName')}
        </Text>
      ) : null}
      <Text size="sm">
        {t('machines.level.label', { level: levelText(machine.level) })} · {reasonText(machine.levelReason)}
      </Text>
    </>
  );
}

export function MachinePart({ machine, admin = true }: { readonly machine: MachineEntry; readonly admin?: boolean }) {
  const t = useCopy();
  const manages = admin && machine.canManage;
  const confirm = useConfirm();
  const toast = useToast();
  const { optIn, kill, revoke } = useMachineControls(machine.id);

  const stopEverything = async () => {
    const ok = await confirm({
      title: t('machines.kill.title', { machine: machine.name }),
      description: t('machines.kill.description'),
      confirmLabel: t('machines.kill.confirm'),
      tone: 'danger',
    });
    if (!ok) return;
    kill.mutate(undefined, {
      onSuccess: (result) => {
        toast.show({ title: t('machines.kill.done', { count: formatCount(result.ended) }) });
      },
    });
  };
  const revokeIt = async () => {
    const ok = await confirm({
      title: t('machines.revoke.title', { machine: machine.name }),
      description: t('machines.revoke.description'),
      confirmLabel: t('machines.revoke.confirm'),
      tone: 'danger',
    });
    if (ok) revoke.mutate();
  };

  return (
    <Stack gap="4">
      {manages ? (
        <Switch
          label={t('machines.optIn.label')}
          description={t('machines.optIn.description')}
          checked={machine.workerEnabled}
          disabled={optIn.isPending}
          onChange={(checked) => {
            optIn.mutate(checked);
          }}
        />
      ) : null}

      {machine.hub === undefined ? null : <HubNotes machine={machine} />}
      {/* What the assistant learned about this computer: its profile and notes (cc/memlane). */}
      {machine.level !== 'none' || machine.mine ? <MachineMemory machineId={machine.id} /> : null}
      <Leases machine={machine} />
      {/* Devices D8: its working trees, with Wipe and "Wipe all on this device" (an SSH machine holds none). */}
      {machine.ssh === undefined ? <DeviceTrees machineId={machine.id} deviceName={machine.name} /> : null}
      {machine.online && machine.level !== 'none' ? <CommandBox machine={machine} /> : null}
      {/* cc232: an interactive terminal where the hub offers the agent's SSH (the server decides the rest). */}
      {machine.online &&
      (machine.hub?.routes.includes('ssh') === true || (machine.ssh !== undefined && machine.level === 'full')) ? (
        <TerminalBox machine={machine} />
      ) : null}

      {manages ? (
        <Inline gap="2" wrap>
          <Button
            variant="danger"
            size="sm"
            loading={kill.isPending}
            disabled={machine.leases.length === 0}
            onClick={() => {
              void stopEverything();
            }}
          >
            {t('machines.kill.button')}
          </Button>
          {machine.hub !== undefined && !machine.hub.merged ? null : (
            <Button
              variant="ghost"
              size="sm"
              loading={revoke.isPending}
              onClick={() => {
                void revokeIt();
              }}
            >
              {t('machines.revoke.button')}
            </Button>
          )}
        </Inline>
      ) : null}
    </Stack>
  );
}
