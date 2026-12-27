/**
 * The Working trees panel (devices D8): the open project's canonical repository (never a working tree, never
 * wipeable: drawn apart, with no Wipe) and every working tree of the project on this server and on the person's
 * devices, in the four states of GET …/worktrees, with Wipe per tree (save-or-discard first when it holds work),
 * "Wipe all other trees", and the project's local inputs (D7). Server projects only. Registered by ./panel.tsx.
 */
import { Badge, Button, Card, EmptyState, Heading, Inline, ScrollArea, Stack, StateView, Text } from '@cuckcode/ui';
import { useCallback } from 'react';
import type { ProjectWorktrees } from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { isWipeable, TreeItem, useProjectWorktrees, useWipeFlow } from '../../../../app/worktrees/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { InputsSetting } from './InputsSetting.tsx';

/** The open project's trees (the side bar's panel). */
export function WorktreesView() {
  const { project } = useWorkspace();
  return <WorktreesList projectId={project.id} />;
}

function Canonical({ data }: { readonly data: ProjectWorktrees }) {
  const t = useCopy();
  const { canonical } = data;
  return (
    <Card as="section" variant="outline" label={t('worktrees.canonical.title')}>
      <Stack gap="2">
        <Inline gap="2" align="center" wrap>
          <Text weight="semibold">{t('worktrees.canonical.title')}</Text>
          <Badge tone="accent">{t('worktrees.canonical.badge')}</Badge>
        </Inline>
        <Text mono size="sm" truncate>
          {canonical.head === null
            ? t('worktrees.canonical.noCommit', { branch: canonical.branch })
            : t('worktrees.canonical.head', { branch: canonical.branch, head: canonical.head.slice(0, 10) })}
        </Text>
        <Text mono size="sm" tone="muted" truncate>
          {canonical.path}
        </Text>
        <Text size="sm" tone="subtle">
          {t('worktrees.canonical.note')}
        </Text>
      </Stack>
    </Card>
  );
}

export function WorktreesList({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const query = useProjectWorktrees(projectId);
  const flow = useWipeFlow();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <ScrollArea label={t('worktrees.title')} focusable>
      <Stack as="section" gap="4" padding="2" aria-labelledby="worktrees-title">
        <Stack gap="2">
          <Heading level={2} size="lg" id="worktrees-title">
            {t('worktrees.title')}
          </Heading>
          <Text tone="subtle">{t('worktrees.intro')}</Text>
        </Stack>
        <StateView state={state} label={t('worktrees.regionLabel')} errorTitle={t('worktrees.errorTitle')}>
          {(data) => {
            const wipeable = data.trees.filter(isWipeable);
            return (
              <Stack gap="3">
                <Canonical data={data} />
                {data.trees.length === 0 ? (
                  <EmptyState
                    icon="branch"
                    title={t('worktrees.empty.title')}
                    description={t('worktrees.empty.description')}
                  />
                ) : (
                  <Stack as="ul" gap="3">
                    {data.trees.map((tree) => (
                      <TreeItem
                        key={tree.id}
                        tree={tree}
                        busy={flow.pending}
                        onWipe={(chosen) => {
                          void flow.wipeTree(chosen);
                        }}
                      />
                    ))}
                  </Stack>
                )}
                {data.canChange && wipeable.length > 0 ? (
                  <Inline gap="2">
                    <Button
                      variant="danger"
                      size="sm"
                      loading={flow.pending}
                      onClick={() => {
                        void flow.wipeMany({ scope: 'project', projectId }, data.trees, {
                          title: t('worktrees.wipeAll.title'),
                          description: t('worktrees.wipeAll.description'),
                          confirm: t('worktrees.wipeAll.confirm'),
                        });
                      }}
                    >
                      {t('worktrees.wipeAll.button')}
                    </Button>
                  </Inline>
                ) : null}
              </Stack>
            );
          }}
        </StateView>
        <InputsSetting projectId={projectId} />
        {flow.dialog}
      </Stack>
    </ScrollArea>
  );
}
