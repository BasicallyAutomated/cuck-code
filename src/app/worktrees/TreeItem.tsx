/**
 * One working tree, as both surfaces list it (devices D8): its device ("This server" for the hub) and whether that is
 * online, the folder and branch, commits ahead of and behind the canonical branch, uncommitted files, when its device
 * last reported it, what it is for, its status (queued, missing, wiping and failed said in words), its local inputs,
 * and Wipe when the person may (the flow decides whether to ask save-or-discard first: ./use-wipe-flow.tsx).
 * `showProject` names its project (the fleet view lists several projects' trees).
 */
import { Badge, Button, Card, Inline, Stack, Text, type Tone } from '@cuckcode/ui';
import type { WorkingTree, WorkingTreeStatus } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { formatCount, formatDate } from '../shell/index.ts';
import { deviceLabel, isWipeable } from './use-wipe-flow.tsx';

const STATUS_TONE: Readonly<Record<WorkingTreeStatus, Tone>> = {
  active: 'success',
  missing: 'warning',
  wipe_queued: 'warning',
  wiping: 'neutral',
  wiped: 'neutral',
  failed: 'danger',
};

export interface TreeItemProps {
  readonly tree: WorkingTree;
  readonly onWipe: (tree: WorkingTree) => void;
  readonly busy?: boolean;
  readonly showProject?: boolean;
}

export function TreeItem({ tree, onWipe, busy = false, showProject = false }: TreeItemProps) {
  const t = useCopy();
  const device = deviceLabel(t, tree);
  const hint =
    tree.status === 'missing' || tree.status === 'wipe_queued' || tree.status === 'wiping'
      ? t(`worktrees.statusHint.${tree.status}`)
      : null;
  return (
    <Card as="li" variant="outline" label={t('worktrees.wipe.label', { branch: tree.branch, device })}>
      <Stack gap="2">
        <Inline gap="2" align="center" wrap>
          <Text weight="semibold">{device}</Text>
          <Badge tone={tree.deviceOnline ? 'success' : 'neutral'}>
            {tree.deviceOnline ? t('worktrees.device.online') : t('worktrees.device.offline')}
          </Badge>
          <Badge tone={STATUS_TONE[tree.status]}>{t(`worktrees.status.${tree.status}`)}</Badge>
          <Badge>{t(`worktrees.purpose.${tree.purpose}`)}</Badge>
          {tree.location === 'hub_legacy' ? <Badge tone="neutral">{t('worktrees.legacy')}</Badge> : null}
        </Inline>
        <Text mono size="sm" truncate>
          {tree.branch}
        </Text>
        <Text mono size="sm" tone="muted" truncate>
          {tree.path}
        </Text>
        {showProject ? (
          <Text size="sm" tone="subtle">
            {t('worktrees.devicePanel.project', { project: tree.projectId })}
          </Text>
        ) : null}
        <Text size="sm">
          {tree.ahead === null || tree.behind === null
            ? t('worktrees.counts.unknown')
            : t('worktrees.counts.aheadBehind', { ahead: formatCount(tree.ahead), behind: formatCount(tree.behind) })}
          {' · '}
          {tree.dirtyFiles === null
            ? t('worktrees.counts.dirtyUnknown')
            : tree.dirtyFiles === 0
              ? t('worktrees.counts.clean')
              : t('worktrees.counts.dirty', { count: formatCount(tree.dirtyFiles) })}
        </Text>
        <Text size="sm" tone="subtle">
          {tree.lastSeenAt === null
            ? t('worktrees.neverSeen')
            : t('worktrees.lastSeen', { when: formatDate(tree.lastSeenAt) })}
        </Text>
        {hint === null ? null : (
          <Text size="sm" tone="warning">
            {hint}
          </Text>
        )}
        {tree.wipeError === null ? null : (
          <Text size="sm" tone="danger">
            {t('worktrees.wipeError', { error: tree.wipeError })}
          </Text>
        )}
        {tree.inputs === null || tree.inputs.missing.length === 0 ? null : (
          <Text size="sm" tone="warning">
            {t('worktrees.inputs.missing', { paths: tree.inputs.missing.join(', ') })}
          </Text>
        )}
        {tree.inputs === null || tree.inputs.linked.length === 0 ? null : (
          <Text size="sm" tone="subtle">
            {t('worktrees.inputs.linked', { paths: tree.inputs.linked.join(', ') })}
          </Text>
        )}
        {isWipeable(tree) ? (
          <Inline gap="2">
            <Button
              variant="danger"
              size="sm"
              icon="trash"
              loading={busy}
              onClick={() => {
                onWipe(tree);
              }}
            >
              {t('worktrees.wipe.button')}
            </Button>
          </Inline>
        ) : null}
      </Stack>
    </Card>
  );
}
