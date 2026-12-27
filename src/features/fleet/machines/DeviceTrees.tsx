/**
 * A device's working trees in the fleet's machine view (devices D8): each tree of a project the person can open (the
 * rest only counted), with its project, branch, ahead/behind, uncommitted files, last seen and status, Wipe per tree,
 * and "Wipe all on this device" for its owner or a server admin. Wipes waiting for an offline device are counted. A
 * tree holding work asks save-or-discard first (src/app/worktrees). `machineId` is a machine's id, or `hub` for this
 * server (HUB_DEVICE_ID).
 */
import { Button, Heading, Inline, Stack, StateView, Text } from '@cuckcode/ui';
import { useCallback } from 'react';
import { formatCount, toAsyncState } from '../../../app/shell/index.ts';
import { isWipeable, TreeItem, useDeviceWorktrees, useWipeFlow } from '../../../app/worktrees/index.ts';
import { useCopy } from '../../../copy/index.ts';

export function DeviceTrees({ machineId, deviceName }: { readonly machineId: string; readonly deviceName: string }) {
  const t = useCopy();
  const query = useDeviceWorktrees(machineId);
  const flow = useWipeFlow();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  const titleId = `device-trees-${machineId}`;
  return (
    <Stack as="section" gap="2" aria-labelledby={titleId}>
      <Heading level={3} size="sm" id={titleId}>
        {t('worktrees.devicePanel.title')}
      </Heading>
      <StateView
        state={state}
        label={t('worktrees.devicePanel.title')}
        errorTitle={t('worktrees.devicePanel.errorTitle')}
      >
        {(data) => (
          <Stack gap="2">
            {data.trees.length === 0 ? (
              <Text size="sm" tone="subtle">
                {t('worktrees.devicePanel.empty')}
              </Text>
            ) : (
              <Stack as="ul" gap="2">
                {data.trees.map((tree) => (
                  <TreeItem
                    key={tree.id}
                    tree={tree}
                    showProject
                    busy={flow.pending}
                    onWipe={(chosen) => {
                      void flow.wipeTree(chosen);
                    }}
                  />
                ))}
              </Stack>
            )}
            {data.queued === 0 ? null : (
              <Text size="sm" tone="warning">
                {t('worktrees.devicePanel.queued', { count: formatCount(data.queued) })}
              </Text>
            )}
            {data.hidden === 0 ? null : (
              <Text size="sm" tone="subtle">
                {t('worktrees.devicePanel.hidden', { count: formatCount(data.hidden) })}
              </Text>
            )}
            {data.canWipeAll && data.trees.some(isWipeable) ? (
              <Inline gap="2">
                <Button
                  variant="danger"
                  size="sm"
                  loading={flow.pending}
                  onClick={() => {
                    void flow.wipeMany({ scope: 'device', machineId }, data.trees, {
                      title: t('worktrees.devicePanel.wipeAllTitle', { device: deviceName }),
                      description: t('worktrees.devicePanel.wipeAllDescription'),
                      confirm: t('worktrees.wipeAll.confirm'),
                    });
                  }}
                >
                  {t('worktrees.devicePanel.wipeAll')}
                </Button>
              </Inline>
            ) : null}
          </Stack>
        )}
      </StateView>
      {flow.dialog}
    </Stack>
  );
}
