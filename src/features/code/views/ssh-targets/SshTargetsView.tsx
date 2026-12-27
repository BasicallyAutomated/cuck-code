/**
 * The SSH targets panel (A6.1, A6.2): the project's routers, NAS and hypervisors reached through a paired machine, in
 * the four states of GET …/ssh-targets (loading, error, empty, the list), with "Add a target" above them.
 */
import { Button, Heading, Inline, ScrollArea, Stack, StateView, Text } from '@cuckcode/ui';
import { useCallback, useState } from 'react';
import type { SshTargetsData } from '../../../../api/contract/index.ts';
import { formatCount, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { AddTargetDialog } from './AddTargetDialog.tsx';
import { TargetItem } from './TargetItem.tsx';
import { useSshTargets } from './use-ssh-targets.ts';

const isEmpty = (data: SshTargetsData): boolean => data.targets.length === 0;

/** The open project's targets (the side bar's panel). */
export function SshTargetsView() {
  const { project } = useWorkspace();
  return <SshTargetsList projectId={project.id} />;
}

export function SshTargetsList({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const query = useSshTargets(projectId);
  const [adding, setAdding] = useState(false);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <ScrollArea label={t('sshTargets.title')} focusable>
      <Stack as="section" gap="4" aria-labelledby="ssh-targets-title">
        <Stack gap="2">
          <Heading level={2} size="lg" id="ssh-targets-title">
            {t('sshTargets.title')}
          </Heading>
          <Text tone="subtle">{t('sshTargets.intro')}</Text>
          <Inline gap="2">
            <Button
              icon="plus"
              onClick={() => {
                setAdding(true);
              }}
            >
              {t('sshTargets.add.button')}
            </Button>
          </Inline>
        </Stack>
        <StateView
          state={state}
          label={t('sshTargets.regionLabel')}
          isEmpty={isEmpty}
          empty={{ icon: 'server', title: t('sshTargets.empty.title'), description: t('sshTargets.empty.description') }}
          errorTitle={t('sshTargets.errorTitle')}
        >
          {(data) => (
            <Stack gap="3">
              <Stack as="ul" gap="3">
                {data.targets.map((target) => (
                  <TargetItem key={target.id} projectId={projectId} target={target} />
                ))}
              </Stack>
              {data.hidden === 0 ? null : (
                <Text size="sm" tone="subtle">
                  {t('sshTargets.hidden', { count: formatCount(data.hidden) })}
                </Text>
              )}
            </Stack>
          )}
        </StateView>
        {adding ? <AddTargetDialog projectId={projectId} open={adding} onOpenChange={setAdding} /> : null}
      </Stack>
    </ScrollArea>
  );
}
