/**
 * One SSH target in the panel: the device, the machine it is reached through and whether that machine is online, the
 * pinned host key, the caller's level and why, the read commands, what is using it now, and — for whoever added it or
 * a server admin — on/off and the kill switch. Anyone may end their own lease. The server decides every
 * change; this only offers what `canManage` allows.
 */
import {
  Badge,
  Button,
  Card,
  Heading,
  IconButton,
  Inline,
  Stack,
  Switch,
  Text,
  useConfirm,
  useToast,
} from '@cuckcode/ui';
import type { SshTargetEntry } from '../../../../api/contract/index.ts';
import { formatCount, formatDate } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useSshTargetControls } from './use-ssh-targets.ts';
import { levelText, reasonText } from './words.ts';

function Leases({ projectId, target }: { readonly projectId: string; readonly target: SshTargetEntry }) {
  const t = useCopy();
  const { endLease } = useSshTargetControls(projectId, target.id);
  return (
    <Stack gap="2">
      <Heading level={4} size="sm">
        {t('sshTargets.leases.title')}
      </Heading>
      {target.leases.length === 0 ? (
        <Text size="sm" tone="subtle">
          {t('sshTargets.leases.none')}
        </Text>
      ) : (
        <Stack as="ul" gap="2">
          {target.leases.map((lease) => (
            <Inline as="li" key={lease.id} gap="2" align="center" wrap>
              <Text size="sm">
                {t('sshTargets.leases.item', {
                  purpose: lease.purpose,
                  level: levelText(lease.level),
                  until: formatDate(lease.expiresAt),
                })}
              </Text>
              {lease.sessionId === null ? null : <Badge tone="neutral">{t('sshTargets.leases.session')}</Badge>}
              {lease.mine ? <Badge tone="accent">{t('sshTargets.leases.yours')}</Badge> : null}
              <IconButton
                icon="stop"
                size="sm"
                variant="ghost"
                label={t('sshTargets.leases.endLabel', { purpose: lease.purpose })}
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

export function TargetItem({ projectId, target }: { readonly projectId: string; readonly target: SshTargetEntry }) {
  const t = useCopy();
  const confirm = useConfirm();
  const toast = useToast();
  const { onOff, kill } = useSshTargetControls(projectId, target.id);
  const stopEverything = async () => {
    const ok = await confirm({
      title: t('sshTargets.kill.title', { target: target.name }),
      description: t('sshTargets.kill.description'),
      confirmLabel: t('sshTargets.kill.confirm'),
      tone: 'danger',
    });
    if (!ok) return;
    kill.mutate(undefined, {
      onSuccess: (result) => {
        toast.show({ title: t('sshTargets.kill.done', { count: formatCount(result.ended) }) });
      },
    });
  };
  return (
    <Card as="li">
      <Stack gap="3">
        <Stack gap="2">
          <Heading level={3} size="md">
            {target.name}
          </Heading>
          <Inline gap="2" wrap>
            {target.canManage ? <Badge tone="accent">{t('sshTargets.badge.yours')}</Badge> : null}
            <Badge tone={target.via.online ? 'success' : 'neutral'}>
              {target.via.online ? t('sshTargets.badge.online') : t('sshTargets.badge.offline')}
            </Badge>
            {target.disabled ? <Badge tone="warning">{t('sshTargets.badge.off')}</Badge> : null}
          </Inline>
          <Text size="sm">
            {t('sshTargets.details.address', { user: target.username, host: target.host, port: String(target.port) })}
          </Text>
          <Text size="sm" tone="subtle">
            {t('sshTargets.details.via', { machine: target.via.machineId, root: target.viaRoot })}
          </Text>
          <Text size="sm" tone="subtle">
            {t('sshTargets.details.credential', { name: target.credentialSecret })}
          </Text>
          <Text size="sm" tone="subtle" mono>
            {t('sshTargets.details.hostKey', { fingerprint: target.hostKey.fingerprint })}
          </Text>
          <Text size="sm">
            {target.readCommands.length === 0
              ? t('sshTargets.details.noReads')
              : t('sshTargets.details.reads', { commands: target.readCommands.join(', ') })}
          </Text>
          <Text size="sm">
            {t('sshTargets.level.label', { level: levelText(target.level) })} · {reasonText(target.levelReason)}
          </Text>
        </Stack>
        {target.canManage ? (
          <Switch
            label={t('sshTargets.onOff.label')}
            description={t('sshTargets.onOff.description')}
            checked={!target.disabled}
            disabled={onOff.isPending}
            onChange={(checked) => {
              onOff.mutate(!checked);
            }}
          />
        ) : null}
        <Leases projectId={projectId} target={target} />
        <Inline gap="2" wrap>
          <Button
            variant="danger"
            size="sm"
            loading={kill.isPending}
            disabled={target.leases.length === 0}
            onClick={() => {
              void stopEverything();
            }}
          >
            {t('sshTargets.kill.button')}
          </Button>
        </Inline>
      </Stack>
    </Card>
  );
}
